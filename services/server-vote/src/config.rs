use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub listen_addr: String,
    pub data_dir: PathBuf,
    pub web_dir: PathBuf,
    pub public_base_url: String,
    pub account_issuer: String,
    pub account_jwks_url: String,
    pub account_api_base: String,
    pub account_client_id: String,
    pub account_extra_clients: Vec<String>,
    pub hash_salt: String,
}

impl AppConfig {
    pub fn from_env() -> Self {
        let listen_addr = env_or("VOTE_LISTEN_ADDR", "127.0.0.1:55028");
        let data_dir = PathBuf::from(env_or("VOTE_DATA_DIR", "./data"));
        let web_dir = PathBuf::from(env_or("VOTE_WEB_DIR", "./web/dist"));
        let public_base_url = env_or("VOTE_PUBLIC_BASE_URL", "https://toupiao.xiaban.xyz")
            .trim_end_matches('/')
            .to_string();
        let account_issuer = env_or("VOTE_ACCOUNT_ISSUER", "https://account.xiangban.xyz");
        let account_jwks_url = env_or(
            "VOTE_ACCOUNT_JWKS_URL",
            "https://account.xiangban.xyz/.well-known/jwks.json",
        );
        let account_api_base = env_or("VOTE_ACCOUNT_API_BASE", "/account-api");
        let account_client_id = env_or("VOTE_ACCOUNT_CLIENT_ID", "xiaban-web");
        let account_extra_clients = std::env::var("VOTE_ACCOUNT_EXTRA_CLIENTS")
            .unwrap_or_else(|_| "xiangban-web,xiaoban-web,xiaoban-desktop".to_string())
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let hash_salt = env_or("VOTE_HASH_SALT", "xiaban-vote-default-salt");

        Self {
            listen_addr,
            data_dir,
            web_dir,
            public_base_url,
            account_issuer,
            account_jwks_url,
            account_api_base,
            account_client_id,
            account_extra_clients,
            hash_salt,
        }
    }
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default.to_string())
}
