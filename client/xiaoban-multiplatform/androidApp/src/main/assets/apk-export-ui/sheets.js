// Sheets and dialogs from the approved mobile prototype (2fd86491), bound to local export state.
function renderHeroIdentity(cfg, subtitle) {
  return `
    <div class="hero-id-card">
      <div class="hero-id-top">
        <button class="app-icon-picker" data-action="toggle-icon" aria-label="修改应用图标" title="点击更换图标">
          ${getIconSvg(cfg.iconId)}
          <span class="app-icon-edit-pip">${ico('pen')}</span>
        </button>
        <div class="name-edit-col">
          <div class="name-input-wrap">
            <input class="name-input" type="text" maxlength="20" value="${esc(cfg.name)}" id="name-input" aria-label="应用名称">
            ${ico('pen', 'name-edit-ico')}
          </div>
          <div class="hero-id-meta tnum">
            <span>${subtitle}</span>
          </div>
        </div>
      </div>
      ${cfg.editingIcon ? `
        <div class="icon-presets">
          ${iconChoices().map(ic => `
            <button class="preset-btn ${cfg.iconId === ic.id ? 'active' : ''}" data-action="icon" data-value="${ic.id}" title="${ic.name}">
              ${getIconSvg(ic.id)}
            </button>
          `).join('')}
          <button class="preset-upload" data-action="photo">${ico('image')}<span>相册</span></button>
        </div>
      ` : ''}
    </div>
  `;
}

function renderOrientationRow(orientation) {
  return `
    <div class="prop-row">
      <div class="prop-l">
        <div class="prop-title">屏幕方向</div>
        <div class="prop-sub">仅用于本次 APK，不改动原作品</div>
      </div>
      <div class="seg-ctrl" role="group" aria-label="横竖屏">
        <button class="${orientation === 'portrait' ? 'active' : ''}" data-action="orient" data-value="portrait">${ico('phone')}<span>竖屏</span></button>
        <button class="${orientation === 'landscape' ? 'active' : ''}" data-action="orient" data-value="landscape">${ico('phoneLand')}<span>横屏</span></button>
      </div>
    </div>
  `;
}

/* 01 · First Export */
function renderFirstExportSheet(cfg) {
  const isWarn = cfg.warnings.length > 0;
  const open = cfg.checkOpen;
  return `
    <div class="scrim" data-action="close">
      <div class="apk-sheet" role="dialog" aria-label="导出 APK">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <div class="sheet-head-left">
            <div>
              <h4>导出 APK</h4>
              <div class="sheet-head-sub">基于当前已保存版本 · 本机离线打包</div>
            </div>
          </div>
          <button class="sheet-icon-btn" data-action="close" aria-label="关闭">${ico('close')}</button>
        </div>

        <div class="sheet-scroll">
          ${renderHeroIdentity(cfg, '自动分配包名 · v1.0.0 (1)')}

          <div class="sec-sep"></div>

          ${renderOrientationRow(cfg.orientation)}

          <div class="sec-sep"></div>

          <button class="check-trigger ${open ? 'open' : ''}" data-action="toggle-check">
            <span class="check-trigger-l"><strong>兼容性检查</strong></span>
            <span class="check-trigger-r">
              <span class="status-pill"><i class="s-dot ${isWarn ? 'warn' : 'ok'}"></i>${isWarn ? '有提示 · 可生成' : '可生成'}</span>
              ${ico('chev', 'chev')}
            </span>
          </button>

          ${open ? `
            <div class="check-detail-list">
              ${isWarn ? `
                <div class="callout warn">
                  <div class="callout-title">${cfg.warnings.length} 项非阻断提示</div>
                  <div class="callout-desc">${cfg.warnings.map(detailHtml).join("<br>")}</div>
                </div>
              ` : ''}
              <div class="check-row">
                <span class="check-row-dot"><i class="s-dot ok"></i></span>
                <div class="check-row-body">
                  <div class="check-row-title">入口、素材与文件限制</div>
                  <div class="check-row-desc">index.html 完整 · ${cfg.fileCount} 个本地文件（${sizeLabel(cfg.totalBytes)}）</div>
                </div>
              </div>
              <div class="check-row">
                <span class="check-row-dot"><i class="s-dot ok"></i></span>
                <div class="check-row-body">
                  <div class="check-row-title">离线能力与独立壳边界</div>
                  <div class="check-row-desc">${cfg.warnings.length ? "本地检查完成，详见上方非阻断提示" : "未检出强联网依赖或宿主专属接口"}</div>
                </div>
              </div>
            </div>
          ` : `
            <div style="margin-top:6px;font-size:12px;color:var(--ink3)">入口、${cfg.fileCount} 项本地文件与离线运行边界均已通过</div>
          `}

          <div class="sec-sep"></div>

          <div class="prop-row" style="min-height:30px">
            <span class="prop-sub">自动分配包名</span>
            <span class="prop-val mono">${esc(cfg.packageName)}</span>
          </div>
          <div class="quiet-note" style="margin-top:10px">
            ${ico('lock')}
            <span>全程本机离线封包与签名，不上传作品；小伴内旧存档不会自动打进 APK。</span>
          </div>
        </div>

        <div class="sheet-footer">
          <button class="btn-primary" data-action="build">
            ${ico('pkg')}<span>生成 APK</span>
          </button>
        </div>
        <div class="sheet-home-bar"></div>
      </div>
    </div>
  `;
}

/* 02 · Re-export (Update Package) */
function renderReexportSheet(cfg) {
  const prevVer = versionLabel(cfg.lastCode);
  const nextVer = versionLabel(cfg.lastCode + 1);
  return `
    <div class="scrim" data-action="close">
      <div class="apk-sheet" role="dialog" aria-label="生成更新包">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <div class="sheet-head-left">
            <div>
              <h4>导出 APK</h4>
              <div class="sheet-head-sub">沿用原包名与本机签名 · 自动递增版本</div>
            </div>
          </div>
          <button class="sheet-icon-btn" data-action="close" aria-label="关闭">${ico('close')}</button>
        </div>

        <div class="sheet-scroll">
          ${renderHeroIdentity(cfg, `${prevVer} → ${nextVer}`)}

          <div class="callout ok" style="margin-top:12px">
            <div class="callout-title">
              <span>覆盖安装保留独立 App 存档</span>
              <span class="status-pill outline" style="height:20px;font-size:11px"><i class="s-dot ok"></i>签名就绪</span>
            </div>
            <div class="callout-desc">将自动沿用 <code>${esc(cfg.packageName)}</code> 与原签名，无需手动填写；小伴内旧存档不自动迁入。</div>
          </div>

          <div class="sec-sep"></div>

          ${renderOrientationRow(cfg.orientation)}

          <div class="prop-row">
            <div class="prop-l"><div class="prop-title">兼容性检查</div></div>
            <span class="status-pill"><i class="s-dot ${cfg.warnings.length ? 'warn' : 'ok'}"></i>${cfg.warnings.length ? '有提示 · 可生成' : '可生成'}</span>
          </div>

          <div class="sec-sep tight"></div>

          <button class="action-row" data-action="open-backup">
            <div class="action-row-l">
              <span class="action-row-ico">${ico('key')}</span>
              <div>
                <div class="action-row-t">加密备份发布身份</div>
                <div class="action-row-s">含包名、签名与版本记录 · 不含游戏存档</div>
              </div>
            </div>
            ${ico('chev', 'chev')}
          </button>
        </div>

        <div class="sheet-footer">
          <button class="btn-primary" data-action="build">
            ${ico('pkg')}<span>生成更新包</span>
          </button>
        </div>
        <div class="sheet-home-bar"></div>
      </div>
    </div>
  `;
}

/* 03 · Check Blocked */
function renderBlockedSheet(cfg) {
  return `
    <div class="scrim" data-action="close">
      <div class="apk-sheet" role="dialog" aria-label="兼容性检查未通过">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <div class="sheet-head-left">
            <div>
              <h4>兼容性检查未通过</h4>
              <div class="sheet-head-sub">需先修复 ${cfg.blockers.length} 项阻断问题，才能生成独立 APK</div>
            </div>
          </div>
          <button class="sheet-icon-btn" data-action="close" aria-label="关闭">${ico('close')}</button>
        </div>

        <div class="sheet-scroll">
          ${findingGroup(cfg.blockers, true)}
          ${cfg.warnings.length ? findingGroup(cfg.warnings, false) : ''}
          <button class="check-trigger ${cfg.passedOpen ? 'open' : ''}" data-action="toggle-passed">
            <span class="check-trigger-l"><strong style="font-size:13px;color:var(--ink2)">已通过项 (${cfg.passed.length})</strong></span>
            <span class="check-trigger-r">
              <span class="status-pill"><i class="s-dot ok"></i>${cfg.passed.map(item => esc(item.label)).join(" / ")}</span>
              ${ico('chev', 'chev')}
            </span>
          </button>
          ${cfg.passedOpen ? `
            <div class="check-detail-list">
              <div class="check-row"><span class="check-row-dot"><i class="s-dot ok"></i></span><div class="check-row-body"><div class="check-row-desc">${cfg.passed.map(item => esc(item.detail)).join(" · ")}</div></div></div>
            </div>
          ` : ''}
        </div>

        <div class="sheet-footer">
          <button class="btn-primary" data-action="fix">
            ${ico('pen')}<span>去修改作品</span>
          </button>
          <button class="btn-secondary" data-action="recheck">
            ${ico('refresh')}<span>重新检查</span>
          </button>
        </div>
        <div class="sheet-home-bar"></div>
      </div>
    </div>
  `;
}

/* 04 · Packaging In Progress (Precision Circular Ring + Hairline Stepper + Cancel Confirm) */
function renderBuildingSheet({ step, progress, askCancel, name, iconId }) {
  const stages = [
    { title: '兼容性检查', sub: '入口、素材与离线边界已通过' },
    { title: '本地资源封包', sub: '写入作品素材、图标与屏幕方向配置' },
    { title: '本机密钥签名', sub: '使用本机发布身份对 APK 签名' },
    { title: '安装包验签', sub: '校验签名完整性与包体结构' },
  ];
  const r = 42;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - progress / 100);

  return `
    <div class="scrim" data-action="ask-cancel">
      <div class="apk-sheet" role="dialog" aria-label="正在本地打包">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <div class="sheet-head-left">
            <div>
              <h4>正在生成 APK</h4>
              <div class="sheet-head-sub">纯本机离线处理 · 不上传作品</div>
            </div>
          </div>
          <button class="sheet-icon-btn" data-action="ask-cancel" aria-label="关闭">${ico('close')}</button>
        </div>

        <div class="sheet-scroll">
          <div class="build-hero">
            <div class="ring-stage">
              <div class="ring-halo"></div>
              <svg class="ring-svg" viewBox="0 0 92 92" aria-hidden="true">
                <circle class="ring-track" cx="46" cy="46" r="${r}"/>
                <circle class="ring-arc" cx="46" cy="46" r="${r}" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"/>
              </svg>
              <div class="ring-app-ico">${getIconSvg(iconId)}</div>
            </div>
            <div class="build-pct tnum">${progress}%</div>
            <div class="build-status-txt">${esc(name)} · ${stages[Math.min(step, 3)].title}…</div>
          </div>

          <div class="sec-sep"></div>

          <div class="stepper">
            ${stages.map((s, idx) => {
              const st = idx < step ? 'done' : idx === step ? 'running' : 'wait';
              return `
                <div class="step-item ${st}">
                  <span class="step-node ${st}">${st === 'done' ? ico('check') : ''}</span>
                  <div class="step-content">
                    <div class="step-head">
                      <span class="step-title">${s.title}</span>
                      <span class="step-state">${st === 'done' ? '已完成' : st === 'running' ? '进行中' : '等待'}</span>
                    </div>
                    <div class="step-desc">${s.sub}</div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <div class="sheet-footer">
          <button class="btn-primary" disabled><span>打包中，请勿离开…</span></button>
          <button class="btn-ghost" data-action="ask-cancel">取消打包</button>
        </div>
        <div class="sheet-home-bar"></div>
      </div>
    </div>
    ${askCancel ? `
      <div class="dialog-mask" data-action="cancel-keep">
        <div class="dialog-card" role="alertdialog" aria-modal="true" aria-label="取消打包确认">
          <h4>正在打包，确定取消吗？</h4>
          <p>取消后将中止当前本机封包并清理临时文件，你修改的应用名称、图标与横竖屏配置会保留。</p>
          <div class="dialog-btns">
            <button class="dialog-primary accent" data-action="cancel-keep">继续打包</button>
            <button class="dialog-cancel" data-action="cancel-confirm" style="color:var(--danger)">确认取消</button>
          </div>
        </div>
      </div>
    ` : ''}
  `;
}

/* 05 · Build Success (Verified Result Showcase + 3-Layer Verification Bar) */
function renderSuccessSheet(cfg) {
  const { name, iconId, orientation, installDialog, saved } = cfg;
  const version = versionLabel(cfg.result.code);
  return `
    <div class="scrim" data-action="close">
      <div class="apk-sheet" role="dialog" aria-label="APK 已生成">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <div class="sheet-head-left">
            <div>
              <h4>APK 已生成</h4>
              <div class="sheet-head-sub">已完成本机打包与签名校验</div>
            </div>
          </div>
          <button class="sheet-icon-btn" data-action="close" aria-label="关闭">${ico('close')}</button>
        </div>

        <div class="sheet-scroll">
          <div class="success-hero">
            <div class="success-glow"></div>
            <div class="success-ico-wrap">
              <div class="success-ico">${getIconSvg(iconId)}</div>
              <span class="success-check">${ico('check')}</span>
            </div>
            <h5 class="success-name">${esc(name)}</h5>
            <div class="success-meta tnum">
              <span>${version}</span>
              <span class="dot">·</span>
              <span>${sizeLabel(cfg.result.bytes)}</span>
              <span class="dot">·</span>
              <span>${orientation === 'landscape' ? '横屏' : '竖屏'}</span>
            </div>
          </div>

          <div class="verify-bar" aria-label="三层验证边界">
            <div class="verify-seg">
              <div class="vt"><i class="s-dot ok"></i>兼容检查</div>
              <div class="vs">已通过</div>
            </div>
            <div class="verify-seg">
              <div class="vt"><i class="s-dot ok"></i>本机验签</div>
              <div class="vs">校验通过</div>
            </div>
            <div class="verify-seg">
              <div class="vt"><i class="s-dot muted"></i>真机验证</div>
              <div class="vs">待安装自测</div>
            </div>
          </div>

          <div class="sec-sep"></div>

          <div class="prop-row" style="min-height:28px">
            <span class="prop-sub">应用包名</span>
            <span class="prop-val mono">${esc(cfg.packageName)}</span>
          </div>
          <div class="prop-row" style="min-height:28px;border:0;padding-top:4px">
            <span class="prop-sub">输出文件</span>
            <span class="prop-val mono">${esc(cfg.result.filename)}</span>
          </div>

          <div class="sec-sep tight"></div>

          <button class="action-row" data-action="open-backup">
            <div class="action-row-l">
              <span class="action-row-ico">${ico('key')}</span>
              <div>
                <div class="action-row-t">加密备份发布身份</div>
                <div class="action-row-s">换机后恢复签名，后续覆盖安装可保留存档</div>
              </div>
            </div>
            ${ico('chev', 'chev')}
          </button>
        </div>

        <div class="sheet-footer">
          <button class="btn-primary" data-action="share">
            ${ico('shareNodes')}<span>分享 APK</span>
          </button>
          <div class="btn-row">
            <button class="btn-secondary" data-action="save-apk">
              ${ico(saved ? 'check' : 'download')}<span>${saved ? '已保存' : '保存到文件'}</span>
            </button>
            <button class="btn-outline" data-action="open-install">
              ${ico('phone')}<span>本机试装</span>
            </button>
          </div>
        </div>
        <div class="sheet-home-bar"></div>
      </div>
    </div>
    ${installDialog ? `
      <div class="dialog-mask" data-action="close-install">
        <div class="dialog-card" role="alertdialog" aria-modal="true" aria-label="系统安装确认">
          <h4>交给 Android 系统确认安装</h4>
          <p>小伴不会静默安装应用。接下来将拉起系统安装器，由你亲自确认安装，以便完成真机运行验证。</p>
          <div class="dialog-meta-box tnum">
            应用：${esc(name)} (${version})<br>
            状态：本机验签通过 · 待真机运行验证
          </div>
          <div class="dialog-btns">
            <button class="dialog-primary accent" data-action="confirm-install">前往系统安装器</button>
            <button class="dialog-cancel" data-action="close-install">暂不安装</button>
          </div>
        </div>
      </div>
    ` : ''}
  `;
}

/* 06 · Failure & Retry */
function renderFailedSheet(cfg) {
  const { name, orientation } = cfg;
  const failIdx = cfg.step;
  const failStage = stageNames[failIdx] + (failIdx === 3 ? '未通过' : '失败');
  const failDetail = esc(cfg.error);
  const iconName = iconChoices().find(icon => icon.id === cfg.iconId)?.name || '相册图标';
  return `
    <div class="scrim" data-action="close">
      <div class="apk-sheet" role="dialog" aria-label="生成失败">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <div class="sheet-head-left">
            <div>
              <h4>生成失败</h4>
              <div class="sheet-head-sub">当前配置已保留，无需重新填写</div>
            </div>
          </div>
          <button class="sheet-icon-btn" data-action="close" aria-label="关闭">${ico('close')}</button>
        </div>

        <div class="sheet-scroll">
          <div class="callout err">
            <div class="callout-title">
              <span>${failStage}</span>
              <span class="status-pill outline" style="height:20px;font-size:11px"><i class="s-dot err"></i>已中止</span>
            </div>
            <div class="callout-desc">${failDetail}</div>
          </div>

          <div class="sec-sep"></div>

          <div class="stepper">
            ${stageNames.map((title, idx) => {
              const st = idx < failIdx ? 'done' : idx === failIdx ? 'fail' : 'wait';
              return `
                <div class="step-item ${st}" style="padding-bottom:12px">
                  <span class="step-node ${st}">${st === 'done' ? ico('check') : st === 'fail' ? ico('x') : ''}</span>
                  <div class="step-content">
                    <div class="step-head">
                      <span class="step-title">${title}</span>
                      <span class="step-state">${st === 'done' ? '已通过' : st === 'fail' ? '失败' : '未执行'}</span>
                    </div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>

          <div class="sec-sep tight"></div>

          <div class="sec-eyebrow" style="margin-bottom:8px"><span>已保留配置</span></div>
          <div class="preserved-strip">
            <span class="mini-chip">${esc(name)}</span>
            <span class="mini-chip">${orientation === 'landscape' ? '横屏' : '竖屏'}</span>
            <span class="mini-chip">${iconName}</span>
          </div>
        </div>

        <div class="sheet-footer">
          <button class="btn-primary" data-action="retry">
            ${ico('refresh')}<span>重试打包</span>
          </button>
          <button class="btn-secondary" data-action="back-config">
            <span>返回修改配置</span>
          </button>
        </div>
        <div class="sheet-home-bar"></div>
      </div>
    </div>
  `;
}

/* 07 · Identity Backup, Missing Signature & Restore */
function renderIdentityBackupSheet(cfg) {
  return `
    <div class="scrim" data-action="close">
      <div class="apk-sheet" role="dialog" aria-label="加密备份发布身份">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <div class="sheet-head-left">
            <button class="sheet-icon-btn ghost" data-action="identity-back" aria-label="返回">${ico('back')}</button>
            <div>
              <h4>加密备份发布身份</h4>
              <div class="sheet-head-sub">不展示私钥 · 不包含游戏存档</div>
            </div>
          </div>
          <button class="sheet-icon-btn" data-action="close" aria-label="关闭">${ico('close')}</button>
        </div>

        <div class="sheet-scroll">
          <div class="prop-row" style="min-height:32px">
            <span class="prop-sub">历史包名</span>
            <span class="prop-val mono">${esc(cfg.packageName)}</span>
          </div>
          <div class="prop-row" style="min-height:32px">
            <span class="prop-sub">版本记录</span>
            <span class="prop-val tnum">${versionLabel(cfg.result?.code || cfg.lastCode)}</span>
          </div>
          <div class="prop-row" style="min-height:32px">
            <span class="prop-sub">签名私钥</span>
            <span class="prop-val">本机加密封装（不可见）</span>
          </div>

          <div class="sec-sep"></div>

          <div class="form-field">
            <label>设置备份加密口令（至少 6 位）</label>
            <input class="text-input" type="password" placeholder="恢复身份时需输入此口令" value="${esc(cfg.password)}" id="password-input" autocomplete="off">
          </div>

          <div class="quiet-note" style="margin-top:12px">
            ${ico('alert')}
            <span>发布身份备份<strong>不包含游戏存档</strong>，仅用于新设备继续生成可覆盖安装的更新包。口令遗忘无法找回。</span>
          </div>
        </div>

        <div class="sheet-footer">
          <button class="btn-primary" data-action="do-backup">
            ${ico('download')}<span>导出加密备份 (.xbkey)</span>
          </button>
        </div>
        <div class="sheet-home-bar"></div>
      </div>
    </div>
  `;
}

function renderMissingSignatureSheet(cfg) {
  if (cfg.page === 'restore') {
    return `
      <div class="scrim" data-action="close">
        <div class="apk-sheet" role="dialog" aria-label="恢复发布身份">
          <div class="sheet-handle"></div>
          <div class="sheet-header">
            <div class="sheet-head-left">
              <button class="sheet-icon-btn ghost" data-action="identity-back" aria-label="返回">${ico('back')}</button>
              <div>
                <h4>恢复发布身份</h4>
                <div class="sheet-head-sub">导入加密备份 · 不展示私钥</div>
              </div>
            </div>
            <button class="sheet-icon-btn" data-action="close" aria-label="关闭">${ico('close')}</button>
          </div>

          <div class="sheet-scroll">
            <button class="file-pick-box ${cfg.filePicked ? 'picked' : ''}" data-action="pick-keyfile">
              <span class="file-pick-ico">${ico(cfg.filePicked ? 'check' : 'file')}</span>
              <div style="min-width:0">
                <div style="font-size:13.5px;font-weight:600;color:var(--ink)">${cfg.filePicked ? esc(cfg.filePicked) : '选择加密备份文件 (.xbkey)'}</div>
                <div style="font-size:11.5px;color:var(--ink3);margin-top:2px">${cfg.filePicked ? '已选择文件，输入口令后验证发布身份' : '从本机文件中选择此前导出的备份'}</div>
              </div>
            </button>

            <div class="form-field" style="margin-top:14px">
              <label>输入备份口令</label>
              <input class="text-input" type="password" placeholder="输入导出备份时设置的加密口令" value="${esc(cfg.password)}" id="password-input" autocomplete="off">
            </div>

            <div class="quiet-note" style="margin-top:12px">
              ${ico('lock')}
              <span>解密仅在本机安全区完成，不展示私钥明文；恢复后自动续接原版本号与包名，不包含游戏存档。</span>
            </div>
          </div>

          <div class="sheet-footer">
            <button class="btn-primary" ${cfg.filePicked ? '' : 'disabled'} data-action="do-restore">
              ${ico('shieldCheck')}<span>验证并恢复发布身份</span>
            </button>
          </div>
          <div class="sheet-home-bar"></div>
        </div>
      </div>
    `;
  }

  return `
    <div class="scrim" data-action="close">
      <div class="apk-sheet" role="dialog" aria-label="原签名缺失">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <div class="sheet-head-left">
            <div>
              <h4>无法生成更新包</h4>
              <div class="sheet-head-sub">原发布签名缺失 · 已阻止覆盖风险</div>
            </div>
          </div>
          <button class="sheet-icon-btn" data-action="close" aria-label="关闭">${ico('close')}</button>
        </div>

        <div class="sheet-scroll">
          <div class="emblem-hero">
            <span class="emblem-circle">${ico('keyOff')}</span>
            <h5>本机未找到原发布签名</h5>
            <p>《${esc(cfg.name)}》曾发布过 ${versionLabel(cfg.lastCode)}。若换用新签名打包，将无法覆盖安装，且独立 App 内的存档会丢失。</p>
          </div>

          <div class="sec-sep"></div>

          <div class="prop-row" style="min-height:30px">
            <span class="prop-sub">历史包名</span>
            <span class="prop-val mono">${esc(cfg.packageName)}</span>
          </div>
          <div class="prop-row" style="min-height:30px">
            <span class="prop-sub">上次发布版本</span>
            <span class="prop-val tnum">${versionLabel(cfg.result?.code || cfg.lastCode)}</span>
          </div>
          <div class="prop-row" style="min-height:30px">
            <span class="prop-sub">本机密钥状态</span>
            <span class="status-pill"><i class="s-dot err"></i>缺失</span>
          </div>

          <div class="sec-sep tight"></div>

          <div class="quiet-note">
            ${ico('key')}
            <span>请导入此前导出的加密备份（.xbkey）恢复发布身份。备份不含游戏存档，小伴旧存档也不会自动打进 APK。</span>
          </div>
        </div>

        <div class="sheet-footer">
          <button class="btn-primary" data-action="open-restore">
            ${ico('upload')}<span>恢复发布身份</span>
          </button>
          <button class="btn-secondary" disabled>
            <span>生成更新包（需先恢复签名）</span>
          </button>
        </div>
        <div class="sheet-home-bar"></div>
      </div>
    </div>
  `;
}
