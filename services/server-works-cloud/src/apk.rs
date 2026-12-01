//! 离线独立 Android APK 打包引擎（移植自 client/xiaoban-multiplatform StandaloneApk.kt）。
//!
//! 原理：
//! 1. 读取预编译的模板壳 APK，无需 Android SDK 或 Gradle；
//! 2. 二进制修补 `AndroidManifest.xml`（包名、版本号、应用名、versionCode、横竖屏）；
//! 3. 将用户作品文件写入 `assets/work/`；
//! 4. 为本次导出生成独立的随机 RSA-2048 自签名 X.509 证书，写入标准 APK Signature Scheme v2 Signing Block。

use crate::storage::WorkFile;
use rsa::{
    pkcs1v15::SigningKey,
    pkcs8::EncodePublicKey,
    signature::{SignatureEncoding, Signer},
    RsaPrivateKey,
};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    io::{Cursor, Read, Write},
};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

const TEMPLATE_PACKAGE: &str = "xyz.xiangban.offline.template";
const TEMPLATE_VERSION: &str = "XB_EXPORT_VERSION";
const TEMPLATE_LABEL: &str = "XB_EXPORT_LABEL";

const APK_SIG_BLOCK_MAGIC: &[u8; 16] = b"APK Sig Block 42";
const APK_SIGNATURE_SCHEME_V2_BLOCK_ID: u32 = 0x7109_871a;
const SIG_ALG_RSA_PKCS1_V1_5_WITH_SHA256: u32 = 0x0103;
const CHUNK_SIZE: usize = 1024 * 1024;

#[derive(Debug, Clone)]
pub struct ApkBuildOptions {
    pub app_name: String,
    pub package_name: String,
    pub version_code: i32,
    pub orientation: String, // "portrait" | "landscape"
}

pub fn new_offline_package_name(slug_hint: &str) -> String {
    let clean: String = slug_hint
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        .take(10)
        .collect();
    let suffix = if clean.is_empty() {
        "work".to_string()
    } else {
        clean
    };
    let mut rand_bytes = [0u8; 4];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut rand_bytes);
    let hex: String = rand_bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("xyz.xiangban.offline.w{suffix}{hex}")
}

pub fn build_signed_apk(
    template_apk: &[u8],
    work_files: &[WorkFile],
    opts: &ApkBuildOptions,
) -> Result<Vec<u8>, String> {
    validate_options(opts)?;
    let unsigned = pack_unsigned_apk(template_apk, work_files, opts)?;
    sign_apk_v2(&unsigned)
}

fn validate_options(opts: &ApkBuildOptions) -> Result<(), String> {
    let trimmed = opts.app_name.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 24 || trimmed.chars().any(char::is_control) {
        return Err("应用名称不能为空且不超过 24 个字符".into());
    }
    if opts.orientation != "portrait" && opts.orientation != "landscape" {
        return Err("屏幕方向仅支持 portrait 或 landscape".into());
    }
    if opts.version_code <= 0 {
        return Err("versionCode 必须大于 0".into());
    }
    Ok(())
}

/// 二进制修补模板壳的 AndroidManifest.xml（完全对齐 StandaloneApk.kt 的 AXML 修补算法）。
pub fn patch_android_manifest(
    xml: &[u8],
    package_name: &str,
    version_code: i32,
    app_name: &str,
    orientation: &str,
) -> Result<Vec<u8>, String> {
    if xml.len() < 32 {
        return Err("模板 AndroidManifest.xml 格式无效".into());
    }
    let mut data = xml.to_vec();
    let u16_at = |buf: &[u8], at: usize| -> u16 {
        u16::from_le_bytes([buf[at], buf[at + 1]])
    };
    let u32_at = |buf: &[u8], at: usize| -> u32 {
        u32::from_le_bytes([buf[at], buf[at + 1], buf[at + 2], buf[at + 3]])
    };

    let pool = u16_at(&data, 2) as usize;
    if pool + 24 > data.len() {
        return Err("模板 Manifest 字符串池头越界".into());
    }
    let header = u16_at(&data, pool + 2) as usize;
    let pool_size = u32_at(&data, pool + 4) as usize;
    let count = u32_at(&data, pool + 8) as usize;
    let style_count = u32_at(&data, pool + 12);
    let flags = u32_at(&data, pool + 16);
    let start = u32_at(&data, pool + 20) as usize;
    if u16_at(&data, 0) != 3 || u16_at(&data, pool) != 1 || style_count != 0 || pool + pool_size > data.len() {
        return Err("模板 Manifest 头部与预期不符".into());
    }
    let utf8 = (flags & 256) != 0;
    let version_name = format!("1.0.{}", version_code - 1);

    let mut replacements: HashMap<&str, &str> = HashMap::new();
    replacements.insert(TEMPLATE_PACKAGE, package_name);
    replacements.insert(TEMPLATE_VERSION, &version_name);
    replacements.insert(TEMPLATE_LABEL, app_name);

    let mut extra: Vec<u8> = Vec::new();
    let mut strings: Vec<String> = Vec::with_capacity(count);
    let mut replaced: HashSet<String> = HashSet::new();

    for i in 0..count {
        let slot = pool + header + i * 4;
        if slot + 4 > data.len() {
            return Err("Manifest 字符串索引越界".into());
        }
        let offset = pool + start + u32_at(&data, slot) as usize;
        let value = if utf8 {
            if offset + 2 > data.len() {
                return Err("UTF-8 字符串越界".into());
            }
            let byte_len = data[offset + 1] as usize;
            if byte_len >= 128 || (data[offset] & 0x80) != 0 || offset + 2 + byte_len > data.len() {
                return Err("模板字符串编码超出短字符串约定".into());
            }
            String::from_utf8(data[offset + 2..offset + 2 + byte_len].to_vec())
                .map_err(|_| "Manifest UTF-8 解码失败")?
        } else {
            if offset + 2 > data.len() {
                return Err("UTF-16 字符串越界".into());
            }
            let char_len = u16_at(&data, offset) as usize;
            if char_len >= 32768 || offset + 2 + char_len * 2 > data.len() {
                return Err("Manifest UTF-16 越界".into());
            }
            let u16s: Vec<u16> = (0..char_len)
                .map(|j| u16_at(&data, offset + 2 + j * 2))
                .collect();
            String::from_utf16(&u16s).map_err(|_| "Manifest UTF-16 解码失败")?
        };

        if let Some(&next) = replacements.get(value.as_str()) {
            replaced.insert(value.clone());
            let new_rel = (pool_size - start + extra.len()) as u32;
            data[slot..slot + 4].copy_from_slice(&new_rel.to_le_bytes());
            if utf8 {
                let char_len = next.encode_utf16().count();
                let bytes = next.as_bytes();
                if char_len >= 128 || bytes.len() >= 128 {
                    return Err("替换后的应用名过长".into());
                }
                extra.push(char_len as u8);
                extra.push(bytes.len() as u8);
                extra.extend_from_slice(bytes);
                extra.push(0);
            } else {
                let u16s: Vec<u16> = next.encode_utf16().collect();
                let len = u16s.len() as u16;
                extra.extend_from_slice(&len.to_le_bytes());
                for ch in u16s {
                    extra.extend_from_slice(&ch.to_le_bytes());
                }
                extra.extend_from_slice(&[0, 0]);
            }
        }
        strings.push(value);
    }

    if replaced.len() != replacements.len() {
        return Err("模板 Manifest 缺少预置占位符（包名/版本/名称）".into());
    }
    while extra.len() % 4 != 0 {
        extra.push(0);
    }

    // 清除 SORTED_FLAG 并更新 poolSize 和整文件 size
    let new_flags = flags & !1u32;
    data[pool + 16..pool + 20].copy_from_slice(&new_flags.to_le_bytes());
    let new_pool_size = (pool_size + extra.len()) as u32;
    data[pool + 4..pool + 8].copy_from_slice(&new_pool_size.to_le_bytes());
    let new_file_size = (data.len() + extra.len()) as u32;
    data[4..8].copy_from_slice(&new_file_size.to_le_bytes());

    // 修补 versionCode 和 screenOrientation
    let mut chunk = pool + pool_size;
    let mut patched = HashSet::new();
    let orient_val: i32 = if orientation == "landscape" { 0 } else { 1 };
    while chunk + 8 <= data.len() {
        let size = u32_at(&data, chunk + 4) as usize;
        if size < 8 || chunk + size > data.len() {
            return Err("Manifest XML 块长度无效".into());
        }
        if u16_at(&data, chunk) == 0x0102 {
            let ext = chunk + u16_at(&data, chunk + 2) as usize;
            let elem_idx = u32_at(&data, ext + 4) as usize;
            let element = strings.get(elem_idx).map(String::as_str).unwrap_or("");
            let attr_start = u16_at(&data, ext + 8) as usize;
            let attr_size = u16_at(&data, ext + 10) as usize;
            let attr_count = u16_at(&data, ext + 12) as usize;
            for i in 0..attr_count {
                let attr = ext + attr_start + i * attr_size;
                let key_idx = u32_at(&data, attr + 4) as usize;
                let key = strings.get(key_idx).map(String::as_str).unwrap_or("");
                let next_val = match (element, key) {
                    ("manifest", "versionCode") => version_code,
                    ("activity", "screenOrientation") => orient_val,
                    _ => continue,
                };
                if data[attr + 15] != 16 {
                    return Err("Manifest 属性值类型非整型".into());
                }
                data[attr + 16..attr + 20].copy_from_slice(&next_val.to_le_bytes());
                patched.insert(key.to_string());
            }
        }
        chunk += size;
    }

    if !patched.contains("versionCode") || !patched.contains("screenOrientation") {
        return Err("模板 Manifest 缺少 versionCode 或 screenOrientation 属性".into());
    }

    let mut out = Vec::with_capacity(data.len() + extra.len());
    out.extend_from_slice(&data[..pool + pool_size]);
    out.extend_from_slice(&extra);
    out.extend_from_slice(&data[pool + pool_size..]);
    Ok(out)
}

fn pack_unsigned_apk(
    template_apk: &[u8],
    work_files: &[WorkFile],
    opts: &ApkBuildOptions,
) -> Result<Vec<u8>, String> {
    let mut shell =
        ZipArchive::new(Cursor::new(template_apk)).map_err(|_| "模板壳 APK 损坏或格式无效")?;
    let mut out = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut out);
        for i in 0..shell.len() {
            let mut entry = shell.by_index(i).map_err(|_| "读取模板 APK 条目失败")?;
            if entry.is_dir() {
                continue;
            }
            let name = entry.name().to_string();
            // 跳过旧签名文件，避免残留 v1 签名冲突
            if name.starts_with("META-INF/") {
                continue;
            }
            let mut bytes = Vec::new();
            entry
                .read_to_end(&mut bytes)
                .map_err(|_| format!("读取模板条目失败：{name}"))?;
            let final_bytes = if name == "AndroidManifest.xml" {
                patch_android_manifest(
                    &bytes,
                    &opts.package_name,
                    opts.version_code,
                    opts.app_name.trim(),
                    &opts.orientation,
                )?
            } else {
                bytes
            };
            let method = if entry.compression() == CompressionMethod::Stored {
                CompressionMethod::Stored
            } else {
                CompressionMethod::Deflated
            };
            let file_opts = SimpleFileOptions::default().compression_method(method);
            writer
                .start_file(&name, file_opts)
                .map_err(|e| format!("写入 APK 条目失败：{e}"))?;
            writer
                .write_all(&final_bytes)
                .map_err(|e| format!("写入 APK 数据失败：{e}"))?;
        }

        let work_opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for wf in work_files {
            let entry_path = format!("assets/work/{}", wf.path);
            writer
                .start_file(&entry_path, work_opts)
                .map_err(|e| format!("写入作品资源失败：{e}"))?;
            writer
                .write_all(&wf.bytes)
                .map_err(|e| format!("写入作品字节失败：{e}"))?;
        }
        writer.finish().map_err(|e| format!("封装 APK 失败：{e}"))?;
    }
    Ok(out.into_inner())
}

/// 生成独立随机 RSA-2048 密钥与最小自签名 X.509 DER 证书，并执行标准 APK Signature Scheme v2 签名。
pub fn sign_apk_v2(unsigned_apk: &[u8]) -> Result<Vec<u8>, String> {
    let (cd_offset, eocd_offset) = find_zip_sections(unsigned_apk)?;

    // 为当前导出独立生成一次性随机 RSA-2048 密钥（绝不共用平台主证书）
    let mut rng = rand::thread_rng();
    let private_key =
        RsaPrivateKey::new(&mut rng, 2048).map_err(|e| format!("生成独立签名密钥失败：{e}"))?;
    let public_key_der = private_key
        .to_public_key()
        .to_public_key_der()
        .map_err(|e| format!("导出公钥失败：{e}"))?
        .as_bytes()
        .to_vec();
    let cert_der = build_self_signed_x509(&private_key, &public_key_der)?;

    let sec1 = &unsigned_apk[..cd_offset];
    let sec3 = &unsigned_apk[cd_offset..eocd_offset];
    let sec4 = &unsigned_apk[eocd_offset..];

    // 1. 计算 1 MiB 分块 SHA-256 摘要（APK v2 规范）
    let content_digest = compute_apk_v2_digest(sec1, sec3, sec4);

    // 2. 组装 signed_data
    let digest_entry = {
        let mut b = Vec::new();
        b.extend_from_slice(&SIG_ALG_RSA_PKCS1_V1_5_WITH_SHA256.to_le_bytes());
        write_len_prefixed(&mut b, &content_digest);
        b
    };
    let mut digests_seq = Vec::new();
    write_len_prefixed(&mut digests_seq, &digest_entry);

    let mut certs_seq = Vec::new();
    write_len_prefixed(&mut certs_seq, &cert_der);

    let mut signed_data = Vec::new();
    write_len_prefixed(&mut signed_data, &digests_seq);
    write_len_prefixed(&mut signed_data, &certs_seq);
    signed_data.extend_from_slice(&0u32.to_le_bytes()); // additional attributes (empty)

    // 3. 用 RSASSA-PKCS1-v1_5 + SHA-256 签名 signed_data
    let signing_key = SigningKey::<Sha256>::new(private_key);
    let sig_bytes = signing_key.sign(&signed_data).to_vec();

    let sig_entry = {
        let mut b = Vec::new();
        b.extend_from_slice(&SIG_ALG_RSA_PKCS1_V1_5_WITH_SHA256.to_le_bytes());
        write_len_prefixed(&mut b, &sig_bytes);
        b
    };
    let mut sigs_seq = Vec::new();
    write_len_prefixed(&mut sigs_seq, &sig_entry);

    let mut signer_block = Vec::new();
    write_len_prefixed(&mut signer_block, &signed_data);
    write_len_prefixed(&mut signer_block, &sigs_seq);
    write_len_prefixed(&mut signer_block, &public_key_der);

    let mut signers_seq = Vec::new();
    write_len_prefixed(&mut signers_seq, &signer_block);
    let mut v2_value = Vec::new();
    write_len_prefixed(&mut v2_value, &signers_seq);

    // 4. 封装 APK Signing Block
    let pair_len = (4 + v2_value.len()) as u64;
    let block_size_field = (8 + pair_len + 8 + 16) as u64;
    let mut signing_block = Vec::with_capacity(8 + block_size_field as usize);
    signing_block.extend_from_slice(&block_size_field.to_le_bytes());
    signing_block.extend_from_slice(&pair_len.to_le_bytes());
    signing_block.extend_from_slice(&APK_SIGNATURE_SCHEME_V2_BLOCK_ID.to_le_bytes());
    signing_block.extend_from_slice(&v2_value);
    signing_block.extend_from_slice(&block_size_field.to_le_bytes());
    signing_block.extend_from_slice(APK_SIG_BLOCK_MAGIC);

    // 5. 更新 EOCD 中的 Central Directory 偏移量
    let mut patched_eocd = sec4.to_vec();
    let new_cd_offset = (cd_offset + signing_block.len()) as u32;
    patched_eocd[16..20].copy_from_slice(&new_cd_offset.to_le_bytes());

    let mut out = Vec::with_capacity(unsigned_apk.len() + signing_block.len());
    out.extend_from_slice(sec1);
    out.extend_from_slice(&signing_block);
    out.extend_from_slice(sec3);
    out.extend_from_slice(&patched_eocd);
    Ok(out)
}

pub fn find_zip_sections(apk: &[u8]) -> Result<(usize, usize), String> {
    if apk.len() < 22 {
        return Err("APK 文件过短".into());
    }
    let search_start = apk.len().saturating_sub(22 + 65535);
    let mut eocd_offset = None;
    for i in (search_start..=apk.len() - 22).rev() {
        if &apk[i..i + 4] == b"PK\x05\x06" {
            let comment_len = u16::from_le_bytes([apk[i + 20], apk[i + 21]]) as usize;
            if i + 22 + comment_len == apk.len() {
                eocd_offset = Some(i);
                break;
            }
        }
    }
    let eocd = eocd_offset.ok_or("未找到 ZIP EOCD 目录尾")?;
    let cd_offset = u32::from_le_bytes([apk[eocd + 16], apk[eocd + 17], apk[eocd + 18], apk[eocd + 19]]) as usize;
    if cd_offset > eocd {
        return Err("ZIP Central Directory 偏移无效".into());
    }
    Ok((cd_offset, eocd))
}

fn compute_apk_v2_digest(sec1: &[u8], sec3: &[u8], sec4: &[u8]) -> Vec<u8> {
    let mut chunk_digests: Vec<[u8; 32]> = Vec::new();
    for section in [sec1, sec3, sec4] {
        for chunk in section.chunks(CHUNK_SIZE) {
            let mut h = Sha256::new();
            h.update([0xa5u8]);
            h.update((chunk.len() as u32).to_le_bytes());
            h.update(chunk);
            chunk_digests.push(h.finalize().into());
        }
    }
    let mut top = Sha256::new();
    top.update([0x5au8]);
    top.update((chunk_digests.len() as u32).to_le_bytes());
    for d in &chunk_digests {
        top.update(d);
    }
    top.finalize().to_vec()
}

fn write_len_prefixed(dst: &mut Vec<u8>, bytes: &[u8]) {
    dst.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    dst.extend_from_slice(bytes);
}

// ── 极简 DER X.509 v3 自签名证书编码器（零外部 X.509 crate 依赖） ─────────────

fn build_self_signed_x509(private_key: &RsaPrivateKey, spki_der: &[u8]) -> Result<Vec<u8>, String> {
    // sha256WithRSAEncryption OID: 1.2.840.113549.1.1.11
    let alg_id = der_seq(&[
        &[0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b],
        &[0x05, 0x00],
    ]);
    // version [0] EXPLICIT INTEGER v3 (2)
    let version = der_wrap(0xa0, &[0x02, 0x01, 0x02]);
    // random positive 8-byte serial number
    let mut serial = [0u8; 8];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut serial);
    serial[0] &= 0x7f;
    if serial[0] == 0 {
        serial[0] = 1;
    }
    let serial_der = der_wrap(0x02, &serial);

    // CN=Xiaoban Works Cloud
    let cn_oid = [0x06, 0x03, 0x55, 0x04, 0x03];
    let cn_val = der_wrap(0x0c, b"Xiaoban Works Cloud");
    let atv = der_seq(&[&cn_oid, &cn_val]);
    let rdn = der_wrap(0x31, &atv);
    let name = der_seq(&[&rdn]);

    // Validity: 2025-01-01 to 2050-01-01 (GeneralizedTime)
    let not_before = der_wrap(0x18, b"20250101000000Z");
    let not_after = der_wrap(0x18, b"20500101000000Z");
    let validity = der_seq(&[&not_before, &not_after]);

    let tbs = der_seq(&[
        &version,
        &serial_der,
        &alg_id,
        &name,
        &validity,
        &name,
        spki_der,
    ]);

    let signing_key = SigningKey::<Sha256>::new(private_key.clone());
    let sig = signing_key.sign(&tbs).to_vec();
    let mut bit_string_body = Vec::with_capacity(1 + sig.len());
    bit_string_body.push(0); // unused bits = 0
    bit_string_body.extend_from_slice(&sig);
    let sig_bits = der_wrap(0x03, &bit_string_body);

    Ok(der_seq(&[&tbs, &alg_id, &sig_bits]))
}

fn der_wrap(tag: u8, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(body.len() + 6);
    out.push(tag);
    let len = body.len();
    if len < 128 {
        out.push(len as u8);
    } else if len <= 0xff {
        out.push(0x81);
        out.push(len as u8);
    } else if len <= 0xffff {
        out.push(0x82);
        out.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        out.push(0x84);
        out.extend_from_slice(&(len as u32).to_be_bytes());
    }
    out.extend_from_slice(body);
    out
}

fn der_seq(parts: &[&[u8]]) -> Vec<u8> {
    let mut body = Vec::new();
    for p in parts {
        body.extend_from_slice(p);
    }
    der_wrap(0x30, &body)
}
