//! NEONMARK business core.
//!
//! Everything that decides *what is valid* and *which version wins* lives here
//! and is compiled to WebAssembly. The TypeScript layer only persists and
//! replicates the opaque operations produced by this crate.
//!
//! Consistency model: state-based LWW-Element-Map over an append-only op set.
//! Each entity (bookmark / reading item) is a register. An op carries the full
//! resulting record. The winner for a register is the op with the greatest
//! `(ts, by, id)` tuple. Deleted records stay as tombstones so a late/stale op
//! can never resurrect them.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use wasm_bindgen::prelude::*;

const MAX_URL_LEN: usize = 2048;
const MAX_TITLE_CHARS: usize = 200;
const MAX_TAG_CHARS: usize = 24;
const MAX_TAGS: usize = 8;
const MAX_KEY_LEN: usize = 128;
const MAX_DEVICE_LEN: usize = 64;
const MAX_TS: u64 = 32_503_680_000_000; // year 3000, guards against nonsense clock values
const MAX_OPS_PER_CALL: usize = 20_000;

const ENTITY_BOOKMARK: &str = "bookmark";
const ENTITY_READING: &str = "reading";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CoreError {
    EmptyUrl,
    InvalidUrl,
    InvalidTags,
    InvalidOp,
    DuplicateOp,
    NotFound,
    AlreadyCompleted,
    NotCompleted,
}

impl CoreError {
    fn code(self) -> &'static str {
        match self {
            CoreError::EmptyUrl => "EMPTY_URL",
            CoreError::InvalidUrl => "INVALID_URL",
            CoreError::InvalidTags => "INVALID_TAGS",
            CoreError::InvalidOp => "INVALID_OP",
            CoreError::DuplicateOp => "DUPLICATE_OP",
            CoreError::NotFound => "NOT_FOUND",
            CoreError::AlreadyCompleted => "ALREADY_COMPLETED",
            CoreError::NotCompleted => "NOT_COMPLETED",
        }
    }
}

fn js_err(error: CoreError) -> JsValue {
    JsValue::from_str(error.code())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Bookmark {
    id: String,
    url: String,
    title: String,
    tags: Vec<String>,
    created_at: u64,
    updated_at: u64,
    updated_by: String,
    deleted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ReadingItem {
    id: String,
    url: String,
    title: String,
    added_at: u64,
    completed_at: Option<u64>,
    updated_at: u64,
    updated_by: String,
    deleted: bool,
}

/// An immutable, replicable operation. `bookmark` / `reading` is the complete
/// register value produced by the op. The shape is intentionally JSON-friendly
/// and stable so it can be stored as a plain value in a Yjs `Y.Map`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Op {
    id: String,
    ts: u64,
    by: String,
    entity: String,
    target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bookmark: Option<Bookmark>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reading: Option<ReadingItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Stats {
    bookmarks: usize,
    reading_unread: usize,
    reading_done: usize,
    tags: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    bookmarks: Vec<Bookmark>,
    reading: Vec<ReadingItem>,
    stats: Stats,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Version {
    ts: u64,
    by: String,
    id: String,
}

impl Version {
    fn from_op(op: &Op) -> Self {
        Self {
            ts: op.ts,
            by: op.by.clone(),
            id: op.id.clone(),
        }
    }

    /// Strict total order: timestamp, then device id, then op id. This makes
    /// concurrent updates deterministic on every replica.
    fn newer_than(&self, other: &Version) -> bool {
        (self.ts, self.by.as_str(), self.id.as_str())
            > (other.ts, other.by.as_str(), other.id.as_str())
    }
}

// ---------------------------------------------------------------------------
// Validation / normalization helpers (pure, covered by native unit tests)
// ---------------------------------------------------------------------------

fn is_valid_key(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_KEY_LEN
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
}

fn is_valid_device(value: &str) -> bool {
    is_valid_key(value) && value.len() <= MAX_DEVICE_LEN
}

fn sanitize_device_id(input: &str) -> String {
    let cleaned: String = input
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
        .take(MAX_DEVICE_LEN)
        .collect();
    if cleaned.is_empty() {
        "local".to_string()
    } else {
        cleaned
    }
}

fn now_u64(now_ms: f64) -> u64 {
    if now_ms.is_finite() && now_ms > 0.0 {
        (now_ms.min(MAX_TS as f64)) as u64
    } else {
        0
    }
}

fn sanitize_title(input: &str, fallback: &str) -> String {
    let collapsed = input
        .split_whitespace()
        .map(|part| {
            part.chars()
                .filter(|c| !c.is_control())
                .collect::<String>()
        })
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let limited: String = collapsed.chars().take(MAX_TITLE_CHARS).collect();
    let limited = limited.trim_end();
    if limited.is_empty() {
        fallback.chars().take(MAX_TITLE_CHARS).collect()
    } else {
        limited.to_string()
    }
}

fn host_of(url: &str) -> String {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let authority = rest
        .find(|c| c == '/' || c == '?' || c == '#')
        .map(|i| &rest[..i])
        .unwrap_or(rest);
    if let Some(stripped) = authority.strip_prefix('[') {
        if let Some(end) = stripped.find(']') {
            return stripped[..end].to_string();
        }
    }
    authority.split(':').next().unwrap_or("").to_string()
}

fn default_title(url: &str) -> String {
    let host = host_of(url);
    let host = host.trim_end_matches('.');
    let host = host.strip_prefix("www.").unwrap_or(host);
    if host.is_empty() {
        url.chars().take(MAX_TITLE_CHARS).collect()
    } else {
        host.to_string()
    }
}

/// Accepts bare domains (`example.com/path` => `https://example.com/path`) and
/// returns a canonical `http(s)` URL. Rejects every other scheme, embedded
/// whitespace/control chars, userinfo and non-canonical hosts.
fn normalize_url(input: &str) -> Result<String, CoreError> {
    let raw = input.trim();
    if raw.is_empty() {
        return Err(CoreError::EmptyUrl);
    }
    if raw.len() > MAX_URL_LEN {
        return Err(CoreError::InvalidUrl);
    }
    if raw.chars().any(|c| {
        c.is_whitespace()
            || c.is_control()
            || c == '\\'
            || c == '"'
            || c == '<'
            || c == '>'
            || c == '`'
    }) {
        return Err(CoreError::InvalidUrl);
    }

    let scheme_at_start = raw
        .find("://")
        .map(|i| {
            let prefix = &raw[..i];
            !prefix.is_empty()
                && prefix
                    .chars()
                    .next()
                    .map(|c| c.is_ascii_alphabetic())
                    .unwrap_or(false)
                && prefix
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
        })
        .unwrap_or(false);

    let owned_candidate;
    let candidate: &str = if scheme_at_start {
        raw
    } else {
        // Reject explicit unsupported schemes such as javascript:, mailto:, data:.
        // `localhost:5173` is not a scheme: the part after ':' starts with a digit.
        if let Some(colon) = raw.find(':') {
            let prefix = &raw[..colon];
            let after = &raw[colon + 1..];
            let scheme_shaped = !prefix.is_empty()
                && prefix
                    .chars()
                    .next()
                    .map(|c| c.is_ascii_alphabetic())
                    .unwrap_or(false)
                && prefix
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
                && !prefix.contains('.')
                && !prefix.contains('/')
                && !prefix.contains('?')
                && !prefix.contains('#');
            let port_like = after
                .chars()
                .next()
                .map(|c| c.is_ascii_digit())
                .unwrap_or(false);
            if scheme_shaped && !port_like {
                return Err(CoreError::InvalidUrl);
            }
        }
        owned_candidate = format!("https://{raw}");
        &owned_candidate
    };

    let scheme_end = candidate.find("://").ok_or(CoreError::InvalidUrl)?;
    let scheme = candidate[..scheme_end].to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(CoreError::InvalidUrl);
    }

    let rest = &candidate[scheme_end + 3..];
    if rest.is_empty() {
        return Err(CoreError::InvalidUrl);
    }
    let auth_end = rest
        .find(|c| c == '/' || c == '?' || c == '#')
        .unwrap_or(rest.len());
    let authority = &rest[..auth_end];
    let tail = &rest[auth_end..];
    if authority.is_empty() || authority.contains('@') {
        return Err(CoreError::InvalidUrl);
    }

    let (host_raw, port_raw): (&str, Option<&str>) = if authority.starts_with('[') {
        let close = authority.find(']').ok_or(CoreError::InvalidUrl)?;
        let after = &authority[close + 1..];
        let port = if after.is_empty() {
            None
        } else if let Some(p) = after.strip_prefix(':') {
            Some(p)
        } else {
            return Err(CoreError::InvalidUrl);
        };
        (&authority[..=close], port)
    } else {
        let mut parts = authority.split(':');
        let host = parts.next().unwrap_or("");
        let port = parts.next();
        if parts.next().is_some() {
            return Err(CoreError::InvalidUrl);
        }
        (host, port)
    };

    if port_raw == Some("") {
        return Err(CoreError::InvalidUrl);
    }

    let host = if host_raw.starts_with('[') {
        let inner = &host_raw[1..host_raw.len() - 1];
        if inner.len() < 2
            || !inner.contains(':')
            || !inner
                .chars()
                .all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.')
        {
            return Err(CoreError::InvalidUrl);
        }
        host_raw.to_ascii_lowercase()
    } else {
        let lowered = host_raw.to_lowercase();
        let trimmed = lowered.trim_end_matches('.');
        if trimmed.is_empty() {
            return Err(CoreError::InvalidUrl);
        }
        for label in trimmed.split('.') {
            if label.is_empty() || label.chars().count() > 63 {
                return Err(CoreError::InvalidUrl);
            }
            if label.starts_with('-') || label.ends_with('-') {
                return Err(CoreError::InvalidUrl);
            }
            if !label.chars().all(|c| c.is_alphanumeric() || c == '-') {
                return Err(CoreError::InvalidUrl);
            }
        }
        trimmed.to_string()
    };

    let port: Option<u16> = match port_raw {
        Some(p) => {
            if !p.chars().all(|c| c.is_ascii_digit()) || p.len() > 5 {
                return Err(CoreError::InvalidUrl);
            }
            let n: u32 = p.parse().map_err(|_| CoreError::InvalidUrl)?;
            if n == 0 || n > 65_535 {
                return Err(CoreError::InvalidUrl);
            }
            let n = n as u16;
            if (scheme == "http" && n == 80) || (scheme == "https" && n == 443) {
                None
            } else {
                Some(n)
            }
        }
        None => None,
    };

    let mut out = String::with_capacity(candidate.len() + 8);
    out.push_str(&scheme);
    out.push_str("://");
    out.push_str(&host);
    if let Some(p) = port {
        out.push(':');
        out.push_str(&p.to_string());
    }
    out.push_str(tail);
    if out.len() > MAX_URL_LEN {
        return Err(CoreError::InvalidUrl);
    }
    Ok(out)
}

fn normalize_tags(tags_json: &str) -> Result<Vec<String>, CoreError> {
    let raw: Vec<String> = serde_json::from_str(tags_json).map_err(|_| CoreError::InvalidTags)?;
    let mut out: Vec<String> = Vec::new();
    for tag in raw {
        let cleaned = tag.trim().trim_start_matches('#');
        let mut normalized = String::new();
        for ch in cleaned.chars() {
            if ch.is_control() {
                continue;
            }
            if ch.is_whitespace() {
                normalized.push('-');
            } else {
                for lower in ch.to_lowercase() {
                    normalized.push(lower);
                }
            }
        }
        let normalized = normalized.trim_matches('-');
        let limited: String = normalized.chars().take(MAX_TAG_CHARS).collect();
        let limited = limited.trim_end_matches('-').to_string();
        if limited.is_empty() || out.contains(&limited) {
            continue;
        }
        out.push(limited);
        if out.len() >= MAX_TAGS {
            break;
        }
    }
    Ok(out)
}

fn is_valid_tag(tag: &str) -> bool {
    let len = tag.chars().count();
    len > 0
        && len <= MAX_TAG_CHARS
        && !tag.starts_with('#')
        && !tag.chars().any(|c| c.is_whitespace() || c.is_control())
        && tag.to_lowercase() == tag
}

fn validate_bookmark_record(record: &Bookmark, op: &Op) -> bool {
    if record.id != op.target
        || record.updated_at != op.ts
        || record.updated_by != op.by
        || record.created_at == 0
        || record.created_at > record.updated_at
        || record.updated_at > MAX_TS
    {
        return false;
    }
    if normalize_url(&record.url).map(|u| u != record.url).unwrap_or(true) {
        return false;
    }
    if record.title.is_empty()
        || record.title.chars().count() > MAX_TITLE_CHARS
        || sanitize_title(&record.title, "") != record.title
    {
        return false;
    }
    if record.tags.len() > MAX_TAGS || !record.tags.iter().all(|t| is_valid_tag(t)) {
        return false;
    }
    let unique: HashSet<&String> = record.tags.iter().collect();
    unique.len() == record.tags.len()
}

fn validate_reading_record(record: &ReadingItem, op: &Op) -> bool {
    if record.id != op.target
        || record.updated_at != op.ts
        || record.updated_by != op.by
        || record.added_at == 0
        || record.added_at > record.updated_at
        || record.updated_at > MAX_TS
    {
        return false;
    }
    if let Some(done) = record.completed_at {
        if done == 0 || done > record.updated_at {
            return false;
        }
    }
    if normalize_url(&record.url).map(|u| u != record.url).unwrap_or(true) {
        return false;
    }
    !(record.title.is_empty()
        || record.title.chars().count() > MAX_TITLE_CHARS
        || sanitize_title(&record.title, "") != record.title)
}

// ---------------------------------------------------------------------------
// Engine: the actual state machine
// ---------------------------------------------------------------------------

struct Engine {
    device_id: String,
    clock: u64,
    bookmarks: HashMap<String, Bookmark>,
    bookmark_versions: HashMap<String, Version>,
    reading: HashMap<String, ReadingItem>,
    reading_versions: HashMap<String, Version>,
    seen: HashSet<String>,
}

impl Engine {
    fn new(device_id: impl Into<String>) -> Self {
        Self {
            device_id: sanitize_device_id(&device_id.into()),
            clock: 0,
            bookmarks: HashMap::new(),
            bookmark_versions: HashMap::new(),
            reading: HashMap::new(),
            reading_versions: HashMap::new(),
            seen: HashSet::new(),
        }
    }

    fn set_device_id(&mut self, device_id: &str) {
        self.device_id = sanitize_device_id(device_id);
    }

    /// Hybrid-logical-clock-ish timestamp: wall clock, but never reuses or goes
    /// backwards relative to any op this replica has observed.
    fn next_ts(&mut self, now_ms: f64) -> u64 {
        let base = now_u64(now_ms);
        let next = self.clock.saturating_add(1).min(MAX_TS);
        let ts = base.max(next);
        self.clock = ts;
        ts
    }

    fn ensure_fresh_op_id(&self, op_id: &str) -> Result<(), CoreError> {
        if !is_valid_key(op_id) || self.seen.contains(op_id) {
            return Err(CoreError::InvalidOp);
        }
        Ok(())
    }

    fn ensure_new_entity_id(&self, op_id: &str) -> Result<(), CoreError> {
        self.ensure_fresh_op_id(op_id)?;
        if self.bookmarks.contains_key(op_id) || self.reading.contains_key(op_id) {
            return Err(CoreError::DuplicateOp);
        }
        Ok(())
    }

    fn apply_validated(&mut self, op: Op) {
        if !self.seen.insert(op.id.clone()) {
            return;
        }
        self.clock = self.clock.max(op.ts);
        let version = Version::from_op(&op);
        match op.entity.as_str() {
            ENTITY_BOOKMARK => {
                let should_replace = self
                    .bookmark_versions
                    .get(&op.target)
                    .map(|current| version.newer_than(current))
                    .unwrap_or(true);
                if should_replace {
                    if let Some(record) = op.bookmark.clone() {
                        self.bookmarks.insert(op.target.clone(), record);
                        self.bookmark_versions.insert(op.target.clone(), version);
                    }
                }
            }
            ENTITY_READING => {
                let should_replace = self
                    .reading_versions
                    .get(&op.target)
                    .map(|current| version.newer_than(current))
                    .unwrap_or(true);
                if should_replace {
                    if let Some(record) = op.reading.clone() {
                        self.reading.insert(op.target.clone(), record);
                        self.reading_versions.insert(op.target.clone(), version);
                    }
                }
            }
            _ => {}
        }
    }

    /// Validate an op that came from a remote replica / untrusted storage.
    fn accept_remote_op(&mut self, op: Op) -> bool {
        if !is_valid_key(&op.id)
            || !is_valid_key(&op.target)
            || !is_valid_device(&op.by)
            || op.ts == 0
            || op.ts > MAX_TS
            || self.seen.contains(&op.id)
        {
            return false;
        }
        let valid = match op.entity.as_str() {
            ENTITY_BOOKMARK => match &op.bookmark {
                Some(record) if op.reading.is_none() => validate_bookmark_record(record, &op),
                _ => false,
            },
            ENTITY_READING => match &op.reading {
                Some(record) if op.bookmark.is_none() => validate_reading_record(record, &op),
                _ => false,
            },
            _ => false,
        };
        if !valid {
            return false;
        }
        self.apply_validated(op);
        true
    }

    // ----- bookmark CRUD ---------------------------------------------------

    fn add_bookmark(
        &mut self,
        op_id: &str,
        url: &str,
        title: &str,
        tags_json: &str,
        now_ms: f64,
    ) -> Result<String, CoreError> {
        self.ensure_new_entity_id(op_id)?;
        let url = normalize_url(url)?;
        let tags = normalize_tags(tags_json)?;
        let title = sanitize_title(title, &default_title(&url));
        let ts = self.next_ts(now_ms);
        let record = Bookmark {
            id: op_id.to_string(),
            url,
            title,
            tags,
            created_at: ts,
            updated_at: ts,
            updated_by: self.device_id.clone(),
            deleted: false,
        };
        let op = Op {
            id: op_id.to_string(),
            ts,
            by: self.device_id.clone(),
            entity: ENTITY_BOOKMARK.to_string(),
            target: op_id.to_string(),
            bookmark: Some(record),
            reading: None,
        };
        self.apply_validated(op.clone());
        serde_json::to_string(&op).map_err(|_| CoreError::InvalidOp)
    }

    fn update_bookmark(
        &mut self,
        op_id: &str,
        target: &str,
        url: &str,
        title: &str,
        tags_json: &str,
        now_ms: f64,
    ) -> Result<String, CoreError> {
        self.ensure_fresh_op_id(op_id)?;
        let existing = self
            .bookmarks
            .get(target)
            .filter(|b| !b.deleted)
            .cloned()
            .ok_or(CoreError::NotFound)?;
        let url = normalize_url(url)?;
        let tags = normalize_tags(tags_json)?;
        let title = sanitize_title(title, &default_title(&url));
        let ts = self.next_ts(now_ms);
        let record = Bookmark {
            id: existing.id,
            url,
            title,
            tags,
            created_at: existing.created_at,
            updated_at: ts,
            updated_by: self.device_id.clone(),
            deleted: false,
        };
        let op = Op {
            id: op_id.to_string(),
            ts,
            by: self.device_id.clone(),
            entity: ENTITY_BOOKMARK.to_string(),
            target: target.to_string(),
            bookmark: Some(record),
            reading: None,
        };
        self.apply_validated(op.clone());
        serde_json::to_string(&op).map_err(|_| CoreError::InvalidOp)
    }

    fn delete_bookmark(
        &mut self,
        op_id: &str,
        target: &str,
        now_ms: f64,
    ) -> Result<String, CoreError> {
        self.ensure_fresh_op_id(op_id)?;
        let existing = self
            .bookmarks
            .get(target)
            .filter(|b| !b.deleted)
            .cloned()
            .ok_or(CoreError::NotFound)?;
        let ts = self.next_ts(now_ms);
        let record = Bookmark {
            updated_at: ts,
            updated_by: self.device_id.clone(),
            deleted: true,
            ..existing
        };
        let op = Op {
            id: op_id.to_string(),
            ts,
            by: self.device_id.clone(),
            entity: ENTITY_BOOKMARK.to_string(),
            target: target.to_string(),
            bookmark: Some(record),
            reading: None,
        };
        self.apply_validated(op.clone());
        serde_json::to_string(&op).map_err(|_| CoreError::InvalidOp)
    }

    // ----- reading list ----------------------------------------------------

    fn add_reading(
        &mut self,
        op_id: &str,
        url: &str,
        title: &str,
        now_ms: f64,
    ) -> Result<String, CoreError> {
        self.ensure_new_entity_id(op_id)?;
        let url = normalize_url(url)?;
        let title = sanitize_title(title, &default_title(&url));
        let ts = self.next_ts(now_ms);
        let record = ReadingItem {
            id: op_id.to_string(),
            url,
            title,
            added_at: ts,
            completed_at: None,
            updated_at: ts,
            updated_by: self.device_id.clone(),
            deleted: false,
        };
        let op = Op {
            id: op_id.to_string(),
            ts,
            by: self.device_id.clone(),
            entity: ENTITY_READING.to_string(),
            target: op_id.to_string(),
            bookmark: None,
            reading: Some(record),
        };
        self.apply_validated(op.clone());
        serde_json::to_string(&op).map_err(|_| CoreError::InvalidOp)
    }

    fn set_reading_completed(
        &mut self,
        op_id: &str,
        target: &str,
        completed: bool,
        now_ms: f64,
    ) -> Result<String, CoreError> {
        self.ensure_fresh_op_id(op_id)?;
        let existing = self
            .reading
            .get(target)
            .filter(|r| !r.deleted)
            .cloned()
            .ok_or(CoreError::NotFound)?;
        if completed && existing.completed_at.is_some() {
            return Err(CoreError::AlreadyCompleted);
        }
        if !completed && existing.completed_at.is_none() {
            return Err(CoreError::NotCompleted);
        }
        let ts = self.next_ts(now_ms);
        let record = ReadingItem {
            completed_at: if completed { Some(ts) } else { None },
            updated_at: ts,
            updated_by: self.device_id.clone(),
            ..existing
        };
        let op = Op {
            id: op_id.to_string(),
            ts,
            by: self.device_id.clone(),
            entity: ENTITY_READING.to_string(),
            target: target.to_string(),
            bookmark: None,
            reading: Some(record),
        };
        self.apply_validated(op.clone());
        serde_json::to_string(&op).map_err(|_| CoreError::InvalidOp)
    }

    fn complete_reading(
        &mut self,
        op_id: &str,
        target: &str,
        now_ms: f64,
    ) -> Result<String, CoreError> {
        self.set_reading_completed(op_id, target, true, now_ms)
    }

    fn reopen_reading(
        &mut self,
        op_id: &str,
        target: &str,
        now_ms: f64,
    ) -> Result<String, CoreError> {
        self.set_reading_completed(op_id, target, false, now_ms)
    }

    fn delete_reading(
        &mut self,
        op_id: &str,
        target: &str,
        now_ms: f64,
    ) -> Result<String, CoreError> {
        self.ensure_fresh_op_id(op_id)?;
        let existing = self
            .reading
            .get(target)
            .filter(|r| !r.deleted)
            .cloned()
            .ok_or(CoreError::NotFound)?;
        let ts = self.next_ts(now_ms);
        let record = ReadingItem {
            updated_at: ts,
            updated_by: self.device_id.clone(),
            deleted: true,
            ..existing
        };
        let op = Op {
            id: op_id.to_string(),
            ts,
            by: self.device_id.clone(),
            entity: ENTITY_READING.to_string(),
            target: target.to_string(),
            bookmark: None,
            reading: Some(record),
        };
        self.apply_validated(op.clone());
        serde_json::to_string(&op).map_err(|_| CoreError::InvalidOp)
    }

    // ----- replication / persistence --------------------------------------

    fn load_ops(&mut self, ops_json: &str) -> Result<String, CoreError> {
        let values: Vec<serde_json::Value> =
            serde_json::from_str(ops_json).map_err(|_| CoreError::InvalidOp)?;
        if values.len() > MAX_OPS_PER_CALL {
            return Err(CoreError::InvalidOp);
        }
        self.bookmarks.clear();
        self.bookmark_versions.clear();
        self.reading.clear();
        self.reading_versions.clear();
        self.seen.clear();
        // Note: clock is intentionally kept monotonic across reloads.
        for value in values {
            if let Ok(op) = serde_json::from_value::<Op>(value) {
                self.accept_remote_op(op);
            }
        }
        Ok(self.snapshot_json())
    }

    fn apply_ops(&mut self, ops_json: &str) -> Result<String, CoreError> {
        let values: Vec<serde_json::Value> =
            serde_json::from_str(ops_json).map_err(|_| CoreError::InvalidOp)?;
        if values.len() > MAX_OPS_PER_CALL {
            return Err(CoreError::InvalidOp);
        }
        for value in values {
            if let Ok(op) = serde_json::from_value::<Op>(value) {
                self.accept_remote_op(op);
            }
        }
        Ok(self.snapshot_json())
    }

    fn snapshot(&self) -> Snapshot {
        let mut bookmarks: Vec<Bookmark> = self
            .bookmarks
            .values()
            .filter(|b| !b.deleted)
            .cloned()
            .collect();
        bookmarks.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| b.id.cmp(&a.id))
        });

        let mut reading: Vec<ReadingItem> = self
            .reading
            .values()
            .filter(|r| !r.deleted)
            .cloned()
            .collect();
        reading.sort_by(|a, b| {
            b.added_at
                .cmp(&a.added_at)
                .then_with(|| b.id.cmp(&a.id))
        });

        let mut all_tags: HashSet<&str> = HashSet::new();
        for bookmark in &bookmarks {
            for tag in &bookmark.tags {
                all_tags.insert(tag.as_str());
            }
        }
        let reading_done = reading.iter().filter(|r| r.completed_at.is_some()).count();
        let stats = Stats {
            bookmarks: bookmarks.len(),
            reading_unread: reading.len() - reading_done,
            reading_done,
            tags: all_tags.len(),
        };
        Snapshot {
            bookmarks,
            reading,
            stats,
        }
    }

    fn snapshot_json(&self) -> String {
        serde_json::to_string(&self.snapshot()).unwrap_or_else(|_| {
            "{\"bookmarks\":[],\"reading\":[],\"stats\":{\"bookmarks\":0,\"readingUnread\":0,\"readingDone\":0,\"tags\":0}}".to_string()
        })
    }
}

// ---------------------------------------------------------------------------
// wasm-bindgen boundary
// ---------------------------------------------------------------------------

/// Stateful business core exposed to TypeScript.
///
/// All methods returning JSON return freshly serialized data. Error values are
/// JS strings carrying a stable machine-readable code (e.g. `INVALID_URL`).
#[wasm_bindgen]
pub struct Core {
    engine: Engine,
}

#[wasm_bindgen]
impl Core {
    #[wasm_bindgen(constructor)]
    pub fn new(device_id: String) -> Core {
        Core {
            engine: Engine::new(device_id),
        }
    }

    pub fn set_device_id(&mut self, device_id: &str) {
        self.engine.set_device_id(device_id);
    }

    /// Replace the in-memory op set (startup / IndexedDB restore) and return a
    /// snapshot JSON string.
    pub fn load_ops(&mut self, ops_json: &str) -> Result<String, JsValue> {
        self.engine.load_ops(ops_json).map_err(js_err)
    }

    /// Idempotently merge remote ops using LWW and return a snapshot JSON.
    pub fn apply_ops(&mut self, ops_json: &str) -> Result<String, JsValue> {
        self.engine.apply_ops(ops_json).map_err(js_err)
    }

    pub fn snapshot(&self) -> String {
        self.engine.snapshot_json()
    }

    pub fn add_bookmark(
        &mut self,
        op_id: &str,
        url: &str,
        title: &str,
        tags_json: &str,
        now_ms: f64,
    ) -> Result<String, JsValue> {
        self.engine
            .add_bookmark(op_id, url, title, tags_json, now_ms)
            .map_err(js_err)
    }

    pub fn update_bookmark(
        &mut self,
        op_id: &str,
        target: &str,
        url: &str,
        title: &str,
        tags_json: &str,
        now_ms: f64,
    ) -> Result<String, JsValue> {
        self.engine
            .update_bookmark(op_id, target, url, title, tags_json, now_ms)
            .map_err(js_err)
    }

    pub fn delete_bookmark(
        &mut self,
        op_id: &str,
        target: &str,
        now_ms: f64,
    ) -> Result<String, JsValue> {
        self.engine
            .delete_bookmark(op_id, target, now_ms)
            .map_err(js_err)
    }

    pub fn add_reading(
        &mut self,
        op_id: &str,
        url: &str,
        title: &str,
        now_ms: f64,
    ) -> Result<String, JsValue> {
        self.engine
            .add_reading(op_id, url, title, now_ms)
            .map_err(js_err)
    }

    pub fn complete_reading(
        &mut self,
        op_id: &str,
        target: &str,
        now_ms: f64,
    ) -> Result<String, JsValue> {
        self.engine
            .complete_reading(op_id, target, now_ms)
            .map_err(js_err)
    }

    pub fn reopen_reading(
        &mut self,
        op_id: &str,
        target: &str,
        now_ms: f64,
    ) -> Result<String, JsValue> {
        self.engine
            .reopen_reading(op_id, target, now_ms)
            .map_err(js_err)
    }

    pub fn delete_reading(
        &mut self,
        op_id: &str,
        target: &str,
        now_ms: f64,
    ) -> Result<String, JsValue> {
        self.engine
            .delete_reading(op_id, target, now_ms)
            .map_err(js_err)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_op(json: &str) -> Op {
        serde_json::from_str(json).expect("valid op json")
    }

    fn snapshot_of(engine: &Engine) -> Snapshot {
        engine.snapshot()
    }

    #[test]
    fn normalizes_urls() {
        assert_eq!(
            normalize_url("example.com").unwrap(),
            "https://example.com"
        );
        assert_eq!(
            normalize_url("  Example.COM/Path?q=1#top  ").unwrap(),
            "https://example.com/Path?q=1#top"
        );
        assert_eq!(
            normalize_url("http://example.com:80/a").unwrap(),
            "http://example.com/a"
        );
        assert_eq!(
            normalize_url("https://example.com:443/a").unwrap(),
            "https://example.com/a"
        );
        assert_eq!(
            normalize_url("http://example.com:8080/a").unwrap(),
            "http://example.com:8080/a"
        );
        assert_eq!(
            normalize_url("localhost:5173/x").unwrap(),
            "https://localhost:5173/x"
        );
        assert_eq!(
            normalize_url("http://[::1]:8080/").unwrap(),
            "http://[::1]:8080/"
        );
        assert_eq!(
            normalize_url("https://www.Example.com./x").unwrap(),
            "https://www.example.com/x"
        );
        assert_eq!(
            normalize_url("example.com/foo://bar").unwrap(),
            "https://example.com/foo://bar"
        );
        assert_eq!(
            normalize_url("https://example.com/日本語?q=検索").unwrap(),
            "https://example.com/日本語?q=検索"
        );
    }

    #[test]
    fn rejects_dangerous_or_malformed_urls() {
        for bad in [
            "",
            "   ",
            "javascript:alert(1)",
            "JavaScript://example.com/%0aalert(1)",
            "data:text/html,<script>alert(1)</script>",
            "mailto:a@example.com",
            "ftp://example.com/file",
            "file:///etc/passwd",
            "https://",
            "https://exa mple.com",
            "https://user:pass@example.com",
            "https://example.com:0",
            "https://example.com:99999",
            "https://example.com:abc",
            "https://-bad.com",
            "https://bad-.com",
            "https://a..b.com",
            "https://example.com\\@evil.com",
            "https://example.com/\"onclick",
            "http://exa_mple.com",
        ] {
            assert!(normalize_url(bad).is_err(), "should reject {bad:?}");
        }
    }

    #[test]
    fn normalizes_tags() {
        let tags = normalize_tags(r##"["#Rust","  Web Dev ","rust","#wasm","", "a b c","日本語","＃全角"]"##)
            .unwrap();
        assert_eq!(tags, vec!["rust", "web-dev", "wasm", "a-b-c", "日本語", "＃全角"]);

        let many = serde_json::to_string(&(0..20).map(|i| format!("t{i}")).collect::<Vec<_>>()).unwrap();
        assert_eq!(normalize_tags(&many).unwrap().len(), MAX_TAGS);

        let long = normalize_tags(r#"["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]"#).unwrap();
        assert_eq!(long[0].chars().count(), MAX_TAG_CHARS);

        assert!(normalize_tags("not json").is_err());
        assert!(normalize_tags(r#"[1,2,3]"#).is_err());
    }

    #[test]
    fn derives_and_sanitizes_titles() {
        assert_eq!(default_title("https://www.example.com/a"), "example.com");
        assert_eq!(default_title("http://localhost:5173/"), "localhost");
        assert_eq!(default_title("https://[::1]:8080/"), "::1");
        assert_eq!(
            sanitize_title("  Hello\n\tWorld  ", "fallback"),
            "Hello World"
        );
        assert_eq!(sanitize_title(" \n ", "fallback"), "fallback");
        let long = "x".repeat(400);
        assert_eq!(sanitize_title(&long, "fallback").chars().count(), MAX_TITLE_CHARS);
    }

    #[test]
    fn bookmark_crud_lifecycle() {
        let mut eng = Engine::new("device-a");
        let op = eng
            .add_bookmark("op-1", "example.com", "", r##"["Dev","#rust"]"##, 1_000.0)
            .unwrap();
        let op = parse_op(&op);
        assert_eq!(op.ts, 1_000);
        let snap = snapshot_of(&eng);
        assert_eq!(snap.bookmarks.len(), 1);
        let b = &snap.bookmarks[0];
        assert_eq!(b.id, "op-1");
        assert_eq!(b.url, "https://example.com");
        assert_eq!(b.title, "example.com");
        assert_eq!(b.tags, vec!["dev", "rust"]);
        assert_eq!(b.created_at, 1_000);
        assert_eq!(b.updated_at, 1_000);
        assert_eq!(snap.stats.tags, 2);

        // update
        let updated = parse_op(
            &eng.update_bookmark("op-2", "op-1", "https://example.com/new", " New Title ", r#"["read"]"#, 2_000.0)
                .unwrap(),
        );
        assert_eq!(updated.ts, 2_000);
        let snap = snapshot_of(&eng);
        assert_eq!(snap.bookmarks.len(), 1);
        assert_eq!(snap.bookmarks[0].url, "https://example.com/new");
        assert_eq!(snap.bookmarks[0].title, "New Title");
        assert_eq!(snap.bookmarks[0].created_at, 1_000);
        assert_eq!(snap.bookmarks[0].updated_at, 2_000);

        // delete -> tombstone, hidden from snapshot
        let deleted = parse_op(&eng.delete_bookmark("op-3", "op-1", 3_000.0).unwrap());
        assert!(deleted.bookmark.as_ref().unwrap().deleted);
        let snap = snapshot_of(&eng);
        assert!(snap.bookmarks.is_empty());
        assert_eq!(snap.stats.tags, 0);

        // operations on deleted / missing entities fail
        assert_eq!(
            eng.update_bookmark("op-4", "op-1", "example.org", "", "[]", 4_000.0),
            Err(CoreError::NotFound)
        );
        assert_eq!(eng.delete_bookmark("op-5", "op-1", 4_000.0), Err(CoreError::NotFound));
        assert_eq!(
            eng.delete_bookmark("op-1", "missing", 4_000.0),
            Err(CoreError::InvalidOp) // reused op id is rejected
        );
        assert_eq!(eng.delete_bookmark("op-6", "missing", 4_000.0), Err(CoreError::NotFound));
    }

    #[test]
    fn rejects_bad_input_without_mutating_state() {
        let mut eng = Engine::new("device-a");
        assert_eq!(
            eng.add_bookmark("op-1", "javascript:alert(1)", "x", "[]", 1_000.0),
            Err(CoreError::InvalidUrl)
        );
        assert_eq!(
            eng.add_bookmark("op-2", "", "x", "[]", 1_000.0),
            Err(CoreError::EmptyUrl)
        );
        assert_eq!(
            eng.add_bookmark("op-3", "example.com", "x", "nope", 1_000.0),
            Err(CoreError::InvalidTags)
        );
        assert_eq!(
            eng.add_bookmark("bad id!", "example.com", "x", "[]", 1_000.0),
            Err(CoreError::InvalidOp)
        );
        assert!(snapshot_of(&eng).bookmarks.is_empty());

        // failed op ids are not consumed
        let op = eng.add_bookmark("op-4", "example.com", "ok", "[]", 1_000.0).unwrap();
        assert!(op.contains("example.com"));
    }

    #[test]
    fn reading_list_lifecycle() {
        let mut eng = Engine::new("device-a");
        let added = parse_op(&eng.add_reading("r-1", "example.com/article", "", 1_000.0).unwrap());
        assert_eq!(added.reading.as_ref().unwrap().title, "example.com");
        assert_eq!(added.reading.as_ref().unwrap().completed_at, None);

        let snap = snapshot_of(&eng);
        assert_eq!(snap.stats.reading_unread, 1);
        assert_eq!(snap.stats.reading_done, 0);

        let done = parse_op(&eng.complete_reading("r-2", "r-1", 2_000.0).unwrap());
        assert_eq!(done.reading.as_ref().unwrap().completed_at, Some(2_000));
        assert_eq!(done.reading.as_ref().unwrap().added_at, 1_000);
        let snap = snapshot_of(&eng);
        assert_eq!(snap.stats.reading_unread, 0);
        assert_eq!(snap.stats.reading_done, 1);

        assert_eq!(
            eng.complete_reading("r-3", "r-1", 3_000.0),
            Err(CoreError::AlreadyCompleted)
        );

        let reopened = parse_op(&eng.reopen_reading("r-4", "r-1", 3_500.0).unwrap());
        assert_eq!(reopened.reading.as_ref().unwrap().completed_at, None);
        let snap = snapshot_of(&eng);
        assert_eq!(snap.stats.reading_unread, 1);
        assert_eq!(snap.stats.reading_done, 0);

        assert_eq!(
            eng.reopen_reading("r-5", "r-1", 3_600.0),
            Err(CoreError::NotCompleted)
        );

        eng.delete_reading("r-6", "r-1", 4_000.0).unwrap();
        let snap = snapshot_of(&eng);
        assert!(snap.reading.is_empty());
        assert_eq!(snap.stats.reading_unread + snap.stats.reading_done, 0);
        assert_eq!(
            eng.complete_reading("r-7", "r-1", 5_000.0),
            Err(CoreError::NotFound)
        );
    }

    #[test]
    fn clock_is_monotonic_even_if_wall_clock_goes_backwards() {
        let mut eng = Engine::new("device-a");
        let first = parse_op(&eng.add_bookmark("op-1", "a.com", "", "[]", 10_000.0).unwrap());
        let second = parse_op(&eng.add_bookmark("op-2", "b.com", "", "[]", 5_000.0).unwrap());
        assert_eq!(first.ts, 10_000);
        assert_eq!(second.ts, 10_001);
        // and each new op also advances the clock
        let third = parse_op(&eng.update_bookmark("op-3", "op-1", "a.com/2", "", "[]", 100.0).unwrap());
        assert_eq!(third.ts, 10_002);
    }

    #[test]
    fn lww_merges_concurrent_ops_independent_of_order() {
        // Two replicas start from the same base op and diverge offline.
        let mut a = Engine::new("device-a");
        let mut b = Engine::new("device-b");
        let base = parse_op(&a.add_bookmark("seed", "example.com", "Original", r##"["one"]"##, 1_000.0).unwrap());
        let snapshot_json = serde_json::to_string(&vec![base.clone()]).unwrap();
        a.load_ops(&snapshot_json).unwrap();
        b.load_ops(&snapshot_json).unwrap();

        // A edits earlier, B deletes later (by wall clock) -> B wins.
        let a_edit = parse_op(&a
            .update_bookmark("a-edit", "seed", "https://a.example.com", "From A", r##"["a"]"##, 2_000.0)
            .unwrap());
        let b_delete = parse_op(&b.delete_bookmark("b-delete", "seed", 3_000.0).unwrap());

        let merged_ab = serde_json::to_string(&vec![base.clone(), a_edit.clone(), b_delete.clone()]).unwrap();
        let merged_ba = serde_json::to_string(&vec![base.clone(), b_delete.clone(), a_edit.clone()]).unwrap();
        let mut ab = Engine::new("replica");
        let mut ba = Engine::new("replica");
        let snap_ab: Snapshot = serde_json::from_str(&ab.load_ops(&merged_ab).unwrap()).unwrap();
        let snap_ba: Snapshot = serde_json::from_str(&ba.load_ops(&merged_ba).unwrap()).unwrap();
        assert_eq!(snap_ab, snap_ba);
        assert!(snap_ab.bookmarks.is_empty(), "delete with later ts must win");

        // A stale edit that arrives after the delete must not resurrect the record.
        let mut stale = Engine::new("replica");
        let base_only = serde_json::to_string(&vec![base.clone(), b_delete.clone()]).unwrap();
        let snap_before: Snapshot = serde_json::from_str(&stale.load_ops(&base_only).unwrap()).unwrap();
        assert!(snap_before.bookmarks.is_empty());
        let snap_after: Snapshot = serde_json::from_str(
            &stale
                .apply_ops(&serde_json::to_string(&vec![a_edit.clone()]).unwrap())
                .unwrap(),
        )
        .unwrap();
        assert_eq!(snap_before, snap_after);
    }

    #[test]
    fn lww_tie_break_is_deterministic_and_delete_can_be_overridden_by_newer_put() {
        let mut a = Engine::new("device-a");
        let mut b = Engine::new("device-b");
        let base = parse_op(&a.add_bookmark("seed", "example.com", "Base", "[]", 1_000.0).unwrap());
        let base_json = format!("[{}]", serde_json::to_string(&base).unwrap());
        a.load_ops(&base_json).unwrap();
        b.load_ops(&base_json).unwrap();

        // same timestamp on both -> device id acts as deterministic tie-break, "device-b" > "device-a"
        let a_edit = parse_op(&a
            .update_bookmark("a-edit", "seed", "https://a.example.com", "A", "[]", 2_000.0)
            .unwrap());
        let b_edit = parse_op(&b
            .update_bookmark("b-edit", "seed", "https://b.example.com", "B", "[]", 2_000.0)
            .unwrap());
        let ops_ab = serde_json::to_string(&vec![base.clone(), a_edit.clone(), b_edit.clone()]).unwrap();
        let ops_ba = serde_json::to_string(&vec![base.clone(), b_edit.clone(), a_edit.clone()]).unwrap();

        let mut ab = Engine::new("replica");
        let mut ba = Engine::new("replica");
        let snap_ab: Snapshot = serde_json::from_str(&ab.load_ops(&ops_ab).unwrap()).unwrap();
        let snap_ba: Snapshot = serde_json::from_str(&ba.load_ops(&ops_ba).unwrap()).unwrap();
        assert_eq!(snap_ab, snap_ba);
        assert_eq!(snap_ab.bookmarks[0].title, "B");
        assert_eq!(snap_ab.bookmarks[0].updated_by, "device-b");

        // Stale ops must not overwrite newer state.
        let mut stale = Engine::new("replica");
        let snap_stale: Snapshot = serde_json::from_str(&stale.load_ops(&ops_ab).unwrap()).unwrap();
        // An op created offline by a replica that has only seen the base is stale
        // and must not overwrite the newer merged state.
        let mut offline = Engine::new("device-a");
        offline.load_ops(&base_json).unwrap();
        let old_a = parse_op(
            &offline
                .update_bookmark("a-edit-2", "seed", "https://a2.example.com", "A2", "[]", 1_500.0)
                .unwrap(),
        );
        let snap_after: Snapshot = serde_json::from_str(
            &stale
                .apply_ops(&serde_json::to_string(&vec![old_a]).unwrap())
                .unwrap(),
        )
        .unwrap();
        assert_eq!(snap_stale, snap_after);

        // An op created after observing the newer state is causally later, even
        // if its wall clock is behind, and therefore wins.
        let late_a = parse_op(
            &a.update_bookmark("a-edit-3", "seed", "https://a3.example.com", "A3", "[]", 1_500.0)
                .unwrap(),
        );
        assert_eq!(late_a.ts, 2_001);
        let snap_late: Snapshot = serde_json::from_str(
            &stale
                .apply_ops(&serde_json::to_string(&vec![late_a]).unwrap())
                .unwrap(),
        )
        .unwrap();
        assert_eq!(snap_late.bookmarks[0].title, "A3");
    }

    #[test]
    fn newer_put_after_delete_wins_and_tombstones_block_stale_ops() {
        let mut a = Engine::new("device-a");
        let mut b = Engine::new("device-b");
        let base = parse_op(&a.add_bookmark("seed", "example.com", "Base", "[]", 1_000.0).unwrap());
        let base_json = format!("[{}]", serde_json::to_string(&base).unwrap());
        a.load_ops(&base_json).unwrap();
        b.load_ops(&base_json).unwrap();

        let delete = parse_op(&b.delete_bookmark("b-del", "seed", 2_000.0).unwrap());
        // A has not seen the delete yet; make a later edit. Because A's clock starts at 1_000,
        // wall clock 3_000 makes its edit win after merge.
        let edit = parse_op(&a
            .update_bookmark("a-edit", "seed", "https://a.example.com", "Alive", "[]", 3_000.0)
            .unwrap());

        let merged = serde_json::to_string(&vec![base, delete, edit]).unwrap();
        let mut m = Engine::new("replica");
        let snap: Snapshot = serde_json::from_str(&m.load_ops(&merged).unwrap()).unwrap();
        assert_eq!(snap.bookmarks.len(), 1);
        assert_eq!(snap.bookmarks[0].title, "Alive");

        // stale delete loses
        let mut m2 = Engine::new("replica");
        let snap2: Snapshot = serde_json::from_str(&m2.load_ops(&merged).unwrap()).unwrap();
        assert_eq!(snap2.bookmarks.len(), 1);
        // replay / duplicate ops are idempotent
        let snap3: Snapshot = serde_json::from_str(&m2.apply_ops(&merged).unwrap()).unwrap();
        assert_eq!(snap2, snap3);
    }

    #[test]
    fn apply_ops_rejects_forged_or_dangerous_remote_records() {
        let base = parse_op(
            &Engine::new("device-a")
                .add_bookmark("seed", "example.com", "Base", "[]", 1_000.0)
                .unwrap(),
        );
        let mut evil_url = base.clone();
        evil_url.id = "evil-1".into();
        evil_url.target = "evil-1".into();
        evil_url.by = "device-evil".into();
        if let Some(rec) = evil_url.bookmark.as_mut() {
            rec.id = "evil-1".into();
            rec.url = "javascript:alert(1)".into();
            rec.created_at = 2_000;
            rec.updated_at = 2_000;
            rec.updated_by = "device-evil".into();
        }

        // mismatch between op version and record version
        let mut mismatched = base.clone();
        mismatched.id = "evil-2".into();
        if let Some(rec) = mismatched.bookmark.as_mut() {
            rec.updated_at = 500;
        }

        // invalid tag (uppercase / has hash)
        let mut bad_tag = base.clone();
        bad_tag.id = "evil-3".into();
        bad_tag.target = "evil-3".into();
        if let Some(rec) = bad_tag.bookmark.as_mut() {
            rec.id = "evil-3".into();
            rec.tags = vec!["#Bad Tag".into()];
        }

        // unknown entity
        let mut unknown = base.clone();
        unknown.id = "evil-4".into();
        unknown.entity = "admin".into();

        // future timestamp
        let mut future = base.clone();
        future.id = "evil-5".into();
        future.target = "evil-5".into();
        future.ts = MAX_TS + 1;

        // tag with whitespace
        let mut bad_tag_2 = base.clone();
        bad_tag_2.id = "evil-6".into();
        bad_tag_2.target = "evil-6".into();
        if let Some(rec) = bad_tag_2.bookmark.as_mut() {
            rec.id = "evil-6".into();
            rec.tags = vec!["two words".into()];
        }

        let mut eng = Engine::new("replica");
        let snap: Snapshot = serde_json::from_str(
            &eng.apply_ops(
                &serde_json::to_string(&vec![evil_url, mismatched, bad_tag, unknown, future, bad_tag_2, base])
                    .unwrap(),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(snap.bookmarks.len(), 1);
        assert_eq!(snap.bookmarks[0].title, "Base");

        assert!(eng.apply_ops("not json").is_err());
        assert_eq!(eng.apply_ops("{}"), Err(CoreError::InvalidOp));
    }

    #[test]
    fn persists_and_restores_through_load_ops() {
        let mut a = Engine::new("device-a");
        let op1 = a.add_bookmark("op-1", "example.com", "Example", r#"["news"]"#, 1_000.0).unwrap();
        let op2 = a.add_reading("op-2", "example.org/post", "Post", 2_000.0).unwrap();
        let ops = format!("[{op1},{op2},{}]", r#"{"broken":true}"#);
        // A structurally invalid entry is skipped, valid entries still load.
        let mut restored = Engine::new("device-a");
        let snap: Snapshot = serde_json::from_str(&restored.load_ops(&ops).unwrap()).unwrap();
        assert_eq!(snap.bookmarks.len(), 1);
        assert_eq!(snap.reading.len(), 1);
        assert_eq!(snap.stats.bookmarks, 1);
        assert_eq!(snap.stats.reading_unread, 1);
        // Reusing an op id is detected after restore.
        assert_eq!(
            restored.add_bookmark("op-1", "other.com", "", "[]", 3_000.0),
            Err(CoreError::InvalidOp)
        );
        // Invalid top-level JSON fails loudly, malformed entries are skipped.
        assert_eq!(restored.load_ops("[not json"), Err(CoreError::InvalidOp));
        let empty: Snapshot = serde_json::from_str(&restored.load_ops("[null]").unwrap()).unwrap();
        assert!(empty.bookmarks.is_empty() && empty.reading.is_empty());
    }

    #[test]
    fn stress_merge_is_commutative_across_replicas() {
        let mut a = Engine::new("device-a");
        let mut b = Engine::new("device-b");
        let mut ops = Vec::new();
        for i in 0..25 {
            let op_id = format!("a-{i}");
            ops.push(a.add_bookmark(&op_id, &format!("https://a.example/{i}"), &format!("A {i}"), r#"["a"]"#, 1_000.0 + i as f64 * 10.0).unwrap());
        }
        for i in 0..25 {
            let op_id = format!("b-{i}");
            ops.push(b.add_reading(&op_id, &format!("https://b.example/{i}"), &format!("B {i}"), 1_000.0 + i as f64 * 10.0).unwrap());
        }
        // Both replicate everything, then independently mutate the same shared targets.
        let base_json = format!("[{}]", ops.join(","));
        a.load_ops(&base_json).unwrap();
        b.load_ops(&base_json).unwrap();
        let mut more = Vec::new();
        for i in 0..25 {
            if i % 2 == 0 {
                more.push(a.update_bookmark(&format!("a2-{i}"), &format!("a-{i}"), &format!("https://a.example/upd/{i}"), "Updated A", r#"["x"]"#, 5_000.0 + i as f64).unwrap());
            } else {
                more.push(a.delete_reading(&format!("a2-{i}"), &format!("b-{i}"), 5_000.0 + i as f64).unwrap());
            }
            if i % 3 == 0 {
                // b already holds a completed copy of b-{i} from a's delete; device-b's own clock
                // must advance past a's timestamp by using a later wall-clock value.
                more.push(b.complete_reading(&format!("b2-{i}"), &format!("b-{i}"), 9_000.0 + i as f64).unwrap());
            }
            if i % 5 == 0 {
                more.push(b.delete_bookmark(&format!("b3-{i}"), &format!("a-{i}"), 5_000.0 + i as f64).unwrap());
            }
        }
        more.extend(ops);
        let all_json = format!("[{}]", more.join(","));
        let mut r1 = Engine::new("replica");
        let mut r2 = Engine::new("replica");
        let s1: Snapshot = serde_json::from_str(&r1.load_ops(&all_json).unwrap()).unwrap();
        let s2: Snapshot = serde_json::from_str(&r2.load_ops(&all_json).unwrap()).unwrap();
        assert_eq!(s1, s2);
        assert!(s1.stats.bookmarks > 0);
        assert!(s1.stats.reading_unread + s1.stats.reading_done > 0);
        // Rebuilding from a reversed log produces the exact same state.
        let reversed: Vec<String> = more.iter().rev().cloned().collect();
        let mut r3 = Engine::new("replica");
        let s3: Snapshot = serde_json::from_str(
            &r3.load_ops(&format!("[{}]", reversed.join(","))).unwrap(),
        )
        .unwrap();
        assert_eq!(s1, s3);
    }
}
