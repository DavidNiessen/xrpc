//! HTTP for plugins, limited to the hosts they declared.

use std::{
    collections::{BTreeMap, BTreeSet},
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};

use futures::StreamExt;
use reqwest::{
    Client, Method, StatusCode,
    dns::{Addrs, Name, Resolve, Resolving},
    header::{HeaderMap, HeaderName, HeaderValue, LOCATION},
    redirect::Policy,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::{Host, Url};

use crate::manifest::{Permissions, address_setting};

const MAX_REDIRECTS: usize = 5;
const MAX_REQUEST: usize = 1024 * 1024;
const MAX_RESPONSE: usize = 2 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, thiserror::Error)]
pub enum HttpError {
    #[error("\"{0}\" is not a valid address")]
    Url(String),
    #[error("the plugin has no permission for {0}")]
    Forbidden(String),
    #[error("{0} is a local address")]
    Local(String),
    #[error("invalid request: {0}")]
    Request(String),
    #[error("the response is larger than allowed")]
    TooLarge,
    #[error("too many redirects")]
    Redirects,
    #[error("{host} answered with status {status}")]
    Status { host: String, status: u16 },
    #[error("request failed: {0}")]
    Network(String),
}

impl From<reqwest::Error> for HttpError {
    fn from(error: reqwest::Error) -> Self {
        // The address may hold a key, so it stays out of messages and logs.
        let error = error.without_url();
        let mut text = error.to_string();
        let mut source = std::error::Error::source(&error);
        while let Some(inner) = source {
            text = inner.to_string();
            source = inner.source();
        }
        Self::Network(text)
    }
}

/// Addresses that only make sense inside the user's own network.
pub fn is_local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => is_local_v4(ip),
        IpAddr::V6(ip) => is_local_v6(ip),
    }
}

fn is_local_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || a == 0
        || a >= 240
        || (a == 100 && (64..128).contains(&b))
        || (a == 192 && b == 0 && c == 0)
        || (a == 198 && (b == 18 || b == 19))
}

fn is_local_v6(ip: Ipv6Addr) -> bool {
    let segments = ip.segments();
    // Forms that carry an IPv4 address: mapped, compatible, NAT64 and 6to4.
    let embedded = |high: u16, low: u16| {
        let ([a, b], [c, d]) = (high.to_be_bytes(), low.to_be_bytes());
        is_local_v4(Ipv4Addr::new(a, b, c, d))
    };
    match segments {
        [0, 0, 0, 0, 0, 0 | 0xffff, high, low] if ip != Ipv6Addr::LOCALHOST => {
            return embedded(high, low);
        }
        [0x64, 0xff9b, .., high, low] => return embedded(high, low),
        [0x2002, high, low, ..] => return embedded(high, low),
        _ => {}
    }
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || segments[0] & 0xfe00 == 0xfc00
        || segments[0] & 0xffc0 == 0xfe80
}

/// Drops local addresses from every lookup, so a public name cannot point inwards.
struct PublicResolver;

impl Resolve for PublicResolver {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let found = tokio::net::lookup_host((name.as_str(), 0)).await?;
            let public: Vec<SocketAddr> = found.filter(|addr| !is_local(addr.ip())).collect();
            if public.is_empty() {
                return Err(format!("{} is a local address", name.as_str()).into());
            }
            Ok(Box::new(public.into_iter()) as Addrs)
        })
    }
}

/// Where a plugin may connect to.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AllowedHosts {
    /// `example.com` or `*.example.com`, over HTTPS only.
    declared: BTreeSet<String>,
    /// Hosts the user typed into a setting. They may be local and use HTTP.
    personal: Vec<(String, Option<u16>)>,
    /// Only for pictures: all of them.
    any: bool,
}

impl AllowedHosts {
    pub fn new(patterns: &BTreeSet<String>, settings: &BTreeMap<String, Value>) -> Self {
        let mut allowed = Self::default();
        for pattern in patterns {
            match address_setting(pattern) {
                None => {
                    allowed.declared.insert(pattern.clone());
                }
                Some(key) => {
                    let entries = match settings.get(key) {
                        Some(Value::Array(entries)) => entries.as_slice(),
                        Some(entry) => std::slice::from_ref(entry),
                        None => &[],
                    };
                    let hosts = entries.iter().filter_map(Value::as_str);
                    allowed.personal.extend(hosts.filter_map(personal_host));
                }
            }
        }
        allowed
    }

    /// Where the pictures of a plugin may come from. Their address goes to
    /// Discord and to the host, so it could carry data out like any request.
    pub fn for_images(permissions: &Permissions, settings: &BTreeMap<String, Value>) -> Self {
        let mut hosts = &permissions.network | &permissions.images;
        let any = hosts.remove("*");
        Self {
            any,
            ..Self::new(&hosts, settings)
        }
    }

    /// Whether a picture may be shown. `written` is what the user put into the
    /// field, if they did: a host in there is their own choice.
    pub fn allows_image(&self, address: &str, written: Option<&str>) -> bool {
        let Ok(url) = Url::parse(address) else {
            // A key of a picture that was uploaded to Discord.
            return !address.contains("://");
        };
        if self.any || url.host_str().is_none() {
            return true;
        }
        let own = written.and_then(literal_host);
        own.is_some() && own.as_deref() == url.host_str() || self.check(&url).is_ok()
    }

    /// Whether the address is allowed and, if so, whether it may be a local one.
    fn check(&self, url: &Url) -> Result<bool, HttpError> {
        let host = url.host_str().unwrap_or_default().to_owned();
        let personal = self.personal.iter().any(|(name, port)| {
            *name == host && port.is_none_or(|port| url.port_or_known_default() == Some(port))
        });
        if personal && matches!(url.scheme(), "http" | "https") {
            return Ok(true);
        }
        let declared = self
            .declared
            .iter()
            .any(|pattern| match pattern.strip_prefix('*') {
                Some(suffix) => host.len() > suffix.len() && host.ends_with(suffix),
                None => *pattern == host,
            });
        if !declared || url.scheme() != "https" {
            return Err(HttpError::Forbidden(host));
        }
        check_public(url)?;
        Ok(false)
    }
}

/// Refuses a local address that is written out. Names are up to [`PublicResolver`].
fn check_public(url: &Url) -> Result<(), HttpError> {
    let ip: IpAddr = match url.host() {
        Some(Host::Ipv4(ip)) => ip.into(),
        Some(Host::Ipv6(ip)) => ip.into(),
        _ => return Ok(()),
    };
    if is_local(ip) {
        return Err(HttpError::Local(ip.to_string()));
    }
    Ok(())
}

/// The host of an address in a template, unless a value takes part in it.
fn literal_host(template: &str) -> Option<String> {
    let head = template.split('{').next().unwrap_or_default();
    let (_, rest) = head.split_once("://")?;
    if head.len() < template.len() && !rest.contains(['/', '?', '#']) {
        return None;
    }
    Some(Url::parse(head).ok()?.host_str()?.to_owned())
}

/// Reads `nas.local:8096`, `http://192.168.1.2` and similar input.
fn personal_host(text: &str) -> Option<(String, Option<u16>)> {
    let text = text.trim();
    let full = if text.contains("://") {
        text.to_owned()
    } else {
        format!("http://{text}")
    };
    let url = Url::parse(&full).ok()?;
    Some((url.host_str()?.to_owned(), url.port()))
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct HttpRequest {
    pub url: String,
    pub method: Option<String>,
    pub query: BTreeMap<String, Value>,
    pub headers: BTreeMap<String, String>,
    pub body: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub url: String,
    pub headers: BTreeMap<String, String>,
    pub body: String,
}

#[derive(Debug, Clone)]
pub struct HttpClient {
    public: Client,
    personal: Client,
}

impl HttpClient {
    pub fn new(user_agent: &str) -> reqwest::Result<Self> {
        let builder = || {
            Client::builder()
                .user_agent(user_agent)
                .redirect(Policy::none())
                .timeout(TIMEOUT)
                .connect_timeout(Duration::from_secs(10))
        };
        Ok(Self {
            public: builder()
                .https_only(true)
                .dns_resolver(Arc::new(PublicResolver))
                .build()?,
            // Machines at home are reached directly, not through a proxy.
            personal: builder().no_proxy().build()?,
        })
    }

    /// One request on behalf of a plugin.
    pub async fn send(
        &self,
        request: HttpRequest,
        allowed: &AllowedHosts,
    ) -> Result<HttpResponse, HttpError> {
        let mut url = Url::parse(&request.url).map_err(|_| HttpError::Url(request.url.clone()))?;
        for (key, value) in &request.query {
            let text = match value {
                Value::Null => continue,
                Value::String(text) => text.clone(),
                other => other.to_string(),
            };
            url.query_pairs_mut().append_pair(key, &text);
        }
        let mut method = match request.method.as_deref() {
            None => Method::GET,
            Some(name) => Method::from_bytes(name.to_uppercase().as_bytes())
                .ok()
                .filter(|method| *method != Method::CONNECT && *method != Method::TRACE)
                .ok_or_else(|| HttpError::Request(format!("unknown method {name}")))?,
        };
        let mut headers = HeaderMap::new();
        for (name, value) in &request.headers {
            let invalid = |_| HttpError::Request(format!("invalid header {name}"));
            headers.insert(
                HeaderName::from_bytes(name.as_bytes()).map_err(|_| invalid(()))?,
                HeaderValue::from_str(value).map_err(|_| invalid(()))?,
            );
        }
        for reserved in ["host", "content-length", "transfer-encoding", "connection"] {
            headers.remove(reserved);
        }
        let mut body = request.body;
        if body.as_ref().is_some_and(|body| body.len() > MAX_REQUEST) {
            return Err(HttpError::TooLarge);
        }

        for _ in 0..=MAX_REDIRECTS {
            url.set_fragment(None);
            let client = if allowed.check(&url)? {
                &self.personal
            } else {
                &self.public
            };
            let mut outgoing = client
                .request(method.clone(), url.clone())
                .headers(headers.clone());
            if let Some(body) = &body {
                outgoing = outgoing.body(body.clone());
            }
            let response = outgoing.send().await?;
            let status = response.status();
            let target = response
                .headers()
                .get(LOCATION)
                .filter(|_| status.is_redirection())
                .and_then(|value| value.to_str().ok())
                .and_then(|target| url.join(target).ok());
            let Some(target) = target else {
                return read(response, url).await;
            };
            if target.origin() != url.origin() {
                for private in ["authorization", "cookie"] {
                    headers.remove(private);
                }
            }
            let to_get = status == StatusCode::SEE_OTHER
                || (method == Method::POST
                    && matches!(status, StatusCode::MOVED_PERMANENTLY | StatusCode::FOUND));
            if to_get {
                method = Method::GET;
                body = None;
                headers.remove("content-type");
            }
            url = target;
        }
        Err(HttpError::Redirects)
    }

    /// A download for the app itself, for example a marketplace index.
    pub async fn download(&self, url: &Url, limit: usize) -> Result<Vec<u8>, HttpError> {
        let mut url = url.clone();
        for _ in 0..=MAX_REDIRECTS {
            if url.scheme() != "https" {
                return Err(HttpError::Forbidden(url.to_string()));
            }
            check_public(&url)?;
            let response = self.public.get(url.clone()).send().await?;
            let status = response.status();
            if status.is_redirection() {
                let target = response
                    .headers()
                    .get(LOCATION)
                    .and_then(|value| value.to_str().ok());
                url = target
                    .and_then(|target| url.join(target).ok())
                    .ok_or_else(|| HttpError::Network("redirect without a target".into()))?;
                continue;
            }
            if !status.is_success() {
                return Err(HttpError::Status {
                    host: url.host_str().unwrap_or_default().to_owned(),
                    status: status.as_u16(),
                });
            }
            return collect(response, limit).await;
        }
        Err(HttpError::Redirects)
    }
}

async fn collect(response: reqwest::Response, limit: usize) -> Result<Vec<u8>, HttpError> {
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        if bytes.len() + chunk.len() > limit {
            return Err(HttpError::TooLarge);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn read(response: reqwest::Response, url: Url) -> Result<HttpResponse, HttpError> {
    let status = response.status().as_u16();
    let headers = response
        .headers()
        .iter()
        .filter(|(name, _)| *name != "set-cookie")
        .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_owned())))
        .collect();
    let body = String::from_utf8_lossy(&collect(response, MAX_RESPONSE).await?).into_owned();
    Ok(HttpResponse {
        status,
        url: url.into(),
        headers,
        body,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    use super::*;

    fn allowed(patterns: &[&str], server: &str) -> AllowedHosts {
        AllowedHosts::new(
            &patterns.iter().map(|&pattern| pattern.to_owned()).collect(),
            &[("server".to_owned(), json!(server))].into(),
        )
    }

    fn check(hosts: &AllowedHosts, url: &str) -> Result<bool, HttpError> {
        hosts.check(&Url::parse(url).unwrap())
    }

    #[test]
    fn declared_hosts_need_https_and_an_exact_name() {
        let hosts = allowed(&["api.example.com", "*.cdn.example"], "");
        assert!(!check(&hosts, "https://api.example.com/x").unwrap());
        assert!(!check(&hosts, "https://a.cdn.example").unwrap());
        for url in [
            "http://api.example.com",
            "https://example.com",
            "https://cdn.example",
            "https://evilcdn.example",
            "https://api.example.com.evil.example",
            "https://user@evil.example",
        ] {
            assert!(check(&hosts, url).is_err(), "{url}");
        }
    }

    #[test]
    fn personal_hosts_come_from_settings() {
        let hosts = allowed(&["{settings.server}"], "http://192.168.1.2:8096/jellyfin");
        assert!(check(&hosts, "http://192.168.1.2:8096/x").unwrap());
        assert!(check(&hosts, "http://192.168.1.2:22/").is_err());
        assert!(check(&hosts, "http://127.0.0.1:8096/").is_err());
        assert!(
            check(
                &allowed(&["{settings.server}"], "nas.local"),
                "http://nas.local:99"
            )
            .unwrap()
        );
        assert!(check(&allowed(&["{settings.server}"], ""), "http://nas.local").is_err());
    }

    #[test]
    fn recognises_local_addresses() {
        for ip in [
            "127.0.0.1",
            "10.1.1.1",
            "192.168.0.1",
            "172.16.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "::",
            "fe80::1",
            "fd00::1",
            "::ffff:127.0.0.1",
            "64:ff9b::a00:1",
            "2002:7f00:1::",
        ] {
            assert!(is_local(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "1.1.1.1",
            "2606:4700::1111",
            "::ffff:1.1.1.1",
            "64:ff9b::101:101",
        ] {
            assert!(!is_local(ip.parse().unwrap()), "{ip}");
        }
    }

    /// Answers each connection with the next response and returns the requests.
    async fn serve(responses: Vec<String>) -> (String, tokio::task::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let task = tokio::spawn(async move {
            let mut requests = Vec::new();
            for response in responses {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut buffer = vec![0; 8192];
                let length = stream.read(&mut buffer).await.unwrap();
                requests.push(String::from_utf8_lossy(&buffer[..length]).into_owned());
                let _ = stream.write_all(response.as_bytes()).await;
            }
            requests
        });
        (address, task)
    }

    fn response(status: &str, headers: &str, body: &str) -> String {
        let length = body.len();
        format!(
            "HTTP/1.1 {status}\r\ncontent-length: {length}\r\nconnection: close\r\n{headers}\r\n{body}"
        )
    }

    #[tokio::test]
    async fn sends_query_headers_and_body() {
        let (address, requests) = serve(vec![response("200 OK", "x-a: b\r\n", "{\"ok\":1}")]).await;
        let client = HttpClient::new("test").unwrap();
        let request = HttpRequest {
            url: format!("http://{address}/path"),
            method: Some("post".into()),
            query: [("q".to_owned(), json!("a b")), ("n".to_owned(), json!(3))].into(),
            headers: [("X-Token".to_owned(), "t".to_owned())].into(),
            body: Some("hello".into()),
        };
        let answer = client
            .send(request, &allowed(&["{settings.server}"], &address))
            .await
            .unwrap();
        assert_eq!((answer.status, answer.body.as_str()), (200, "{\"ok\":1}"));
        assert_eq!(answer.headers["x-a"], "b");
        let request = &requests.await.unwrap()[0];
        assert!(
            request.starts_with("POST /path?n=3&q=a+b HTTP/1.1"),
            "{request}"
        );
        assert!(request.contains("x-token: t"));
        assert!(request.ends_with("hello"));
    }

    #[tokio::test]
    async fn checks_every_redirect() {
        let evil = response("302 Found", "location: http://127.0.0.1:1/\r\n", "");
        let (address, _requests) = serve(vec![evil]).await;
        let client = HttpClient::new("test").unwrap();
        let request = HttpRequest {
            url: format!("http://{address}/"),
            ..Default::default()
        };
        let result = client
            .send(request, &allowed(&["{settings.server}"], &address))
            .await;
        assert!(matches!(result, Err(HttpError::Forbidden(_))), "{result:?}");
    }

    #[tokio::test]
    async fn limits_the_response() {
        let (address, _requests) =
            serve(vec![response("200 OK", "", &"x".repeat(MAX_RESPONSE + 1))]).await;
        let client = HttpClient::new("test").unwrap();
        let request = HttpRequest {
            url: format!("http://{address}/"),
            ..Default::default()
        };
        let result = client
            .send(request, &allowed(&["{settings.server}"], &address))
            .await;
        assert!(matches!(result, Err(HttpError::TooLarge)), "{result:?}");
    }

    #[derive(Deserialize)]
    struct ImageCase {
        name: String,
        permissions: Permissions,
        #[serde(default)]
        settings: BTreeMap<String, Value>,
        address: String,
        written: Option<String>,
        allowed: bool,
    }

    #[test]
    fn pictures_only_come_from_known_hosts() {
        let cases: Vec<ImageCase> = serde_json::from_str(include_str!(
            "../../../packages/schema/testdata/images.json"
        ))
        .unwrap();
        for case in cases {
            let hosts = AllowedHosts::for_images(&case.permissions, &case.settings);
            assert_eq!(
                hosts.allows_image(&case.address, case.written.as_deref()),
                case.allowed,
                "{}",
                case.name
            );
        }
    }

    #[tokio::test]
    async fn downloads_never_go_to_local_addresses() {
        let client = HttpClient::new("test").unwrap();
        for url in [
            "https://127.0.0.1:1/x",
            "https://[::1]:1/x",
            "https://192.168.1.1/x",
        ] {
            let result = client.download(&Url::parse(url).unwrap(), 10).await;
            assert!(matches!(result, Err(HttpError::Local(_))), "{result:?}");
        }
    }

    #[tokio::test]
    async fn public_lookups_drop_local_answers() {
        let name: Name = "localhost".parse().unwrap();
        assert!(PublicResolver.resolve(name).await.is_err());
    }
}
