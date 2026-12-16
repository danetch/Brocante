//! HTTP client for the Brocante server.

use crate::protocol::{SyncRequest, SyncResponse};
use serde::Deserialize;
use std::time::Duration;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("not logged in, or the session has expired")]
    Unauthorized,
    /// The server no longer accepts this version of the app (HTTP 426).
    #[error("this version of the app is too old (minimum {min_version})")]
    Outdated { min_version: String },
    #[error("server error {status}: {code}")]
    Server { status: u16, code: String },
    #[error("cannot reach the server: {0}")]
    Network(String),
}

#[derive(Debug, Clone, Deserialize)]
pub struct MeCharacter {
    pub id: i64,
    pub name: String,
    pub realm: String,
    pub faction: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Me {
    pub battletag: Option<String>,
    pub characters: Vec<MeCharacter>,
}

#[derive(Clone)]
pub struct Api {
    http: reqwest::Client,
    base: String,
}

impl Api {
    pub fn new(base_url: &str) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(concat!("BrocanteCompanion/", env!("CARGO_PKG_VERSION")))
            .timeout(Duration::from_secs(30))
            .build()
            .expect("HTTP client");
        Api { http, base: base_url.trim_end_matches('/').to_string() }
    }

    pub fn base_url(&self) -> &str {
        &self.base
    }

    /// Browser URL starting a login whose token is sent back to http://127.0.0.1:<port>/callback.
    pub fn login_url(&self, port: u16) -> String {
        format!("{}/auth/login?app=1&port={port}", self.base)
    }

    async fn check(res: reqwest::Response) -> Result<reqwest::Response, ApiError> {
        let status = res.status();
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(ApiError::Unauthorized);
        }
        if !status.is_success() {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Body {
                error: Option<String>,
                min_version: Option<String>,
            }
            let body = res.json::<Body>().await.ok();
            if status == reqwest::StatusCode::UPGRADE_REQUIRED {
                let min_version = body.and_then(|b| b.min_version).unwrap_or_default();
                return Err(ApiError::Outdated { min_version });
            }
            let code = body.and_then(|b| b.error).unwrap_or_default();
            return Err(ApiError::Server { status: status.as_u16(), code });
        }
        Ok(res)
    }

    pub async fn sync(&self, token: &str, request: &SyncRequest) -> Result<SyncResponse, ApiError> {
        let res = self.http.post(format!("{}/api/sync", self.base)).bearer_auth(token).json(request).send().await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        Self::check(res).await?.json().await.map_err(|e| ApiError::Network(e.to_string()))
    }

    pub async fn me(&self, token: &str) -> Result<Me, ApiError> {
        let res = self.http.get(format!("{}/api/me", self.base)).bearer_auth(token).send().await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        Self::check(res).await?.json().await.map_err(|e| ApiError::Network(e.to_string()))
    }

    pub async fn logout(&self, token: &str) -> Result<(), ApiError> {
        let res = self.http.post(format!("{}/auth/logout", self.base)).bearer_auth(token).send().await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        Self::check(res).await.map(|_| ())
    }
}
