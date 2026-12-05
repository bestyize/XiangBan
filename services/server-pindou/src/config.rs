use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub bind: String,
    pub public_origin: String,
    pub db_path: PathBuf,
    pub static_dir: PathBuf,
    pub account_issuer: String,
    pub account_jwks_url: String,
    pub account_api_base: String,
    pub account_client_id: String,
    pub account_extra_clients: Vec<String>,
}

impl AppConfig {
    pub fn from_env() -> Self {
        let bind = env_or("PINDOU_BIND", "127.0.0.1:55030");
        let public_origin = env_or("PINDOU_PUBLIC_ORIGIN", "https://pindou.xiaban.xyz")
            .trim_end_matches('/')
            .to_string();
        let db_path = PathBuf::from(env_or("PINDOU_DB_PATH", "./data/pindou.db"));
        let static_dir = PathBuf::from(env_or(
            "PINDOU_STATIC_DIR",
            "../../assets/game-prototypes/perler-beads",
        ));
        let account_issuer = env_or("PINDOU_ACCOUNT_ISSUER", "https://account.xiangban.xyz");
        let account_jwks_url = env_or(
            "PINDOU_ACCOUNT_JWKS_URL",
            "https://account.xiangban.xyz/.well-known/jwks.json",
        );
        let account_api_base = env_or("PINDOU_ACCOUNT_API_BASE", "/account-api")
            .trim_end_matches('/')
            .to_string();
        let account_client_id = env_or("PINDOU_ACCOUNT_CLIENT_ID", "xiaban-web");
        let account_extra_clients = std::env::var("PINDOU_ACCOUNT_EXTRA_CLIENTS")
            .unwrap_or_else(|_| "pindou,xiaoban,vote".to_string())
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();

        Self {
            bind,
            public_origin,
            db_path,
            static_dir,
            account_issuer,
            account_jwks_url,
            account_api_base,
            account_client_id,
            account_extra_clients,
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
