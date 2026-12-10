//! Reader for World of Warcraft saved-variables files.
//!
//! These files are a list of `Name = <value>` assignments, where values are Lua literals:
//! nil, booleans, numbers, strings and tables (`{ ["key"] = value, [1] = value, value, }`),
//! with `-- comments`. Tables become JSON objects, or arrays when their keys are 1..n.

use serde_json::{Map, Number, Value};
use std::collections::BTreeMap;

#[derive(Debug, thiserror::Error)]
#[error("saved variables, line {line}: {message}")]
pub struct ParseError {
    pub line: usize,
    pub message: String,
}

struct Parser<'a> {
    src: &'a [u8],
    pos: usize,
}

enum Key {
    Index(i64),
    Name(String),
}

impl<'a> Parser<'a> {
    fn error<T>(&self, message: impl Into<String>) -> Result<T, ParseError> {
        let line = self.src[..self.pos.min(self.src.len())].iter().filter(|&&b| b == b'\n').count() + 1;
        Err(ParseError { line, message: message.into() })
    }

    fn peek(&self) -> Option<u8> {
        self.src.get(self.pos).copied()
    }

    fn skip_space(&mut self) {
        loop {
            while matches!(self.peek(), Some(b' ' | b'\t' | b'\r' | b'\n')) {
                self.pos += 1;
            }
            if self.src[self.pos..].starts_with(b"--") {
                self.pos += 2;
                if self.src[self.pos..].starts_with(b"[[") {
                    match find(&self.src[self.pos..], b"]]") {
                        Some(end) => self.pos += end + 2,
                        None => self.pos = self.src.len(),
                    }
                } else {
                    while !matches!(self.peek(), None | Some(b'\n')) {
                        self.pos += 1;
                    }
                }
                continue;
            }
            break;
        }
    }

    fn expect(&mut self, c: u8) -> Result<(), ParseError> {
        self.skip_space();
        if self.peek() == Some(c) {
            self.pos += 1;
            Ok(())
        } else {
            self.error(format!("expected '{}'", c as char))
        }
    }

    fn identifier(&mut self) -> Option<String> {
        let start = self.pos;
        while matches!(self.peek(), Some(b'a'..=b'z' | b'A'..=b'Z' | b'_' | b'0'..=b'9')) {
            if self.pos == start && self.peek().unwrap().is_ascii_digit() {
                break;
            }
            self.pos += 1;
        }
        (self.pos > start).then(|| String::from_utf8_lossy(&self.src[start..self.pos]).into_owned())
    }

    fn value(&mut self) -> Result<Value, ParseError> {
        self.skip_space();
        match self.peek() {
            Some(b'{') => self.table(),
            Some(b'"' | b'\'') => Ok(Value::String(self.string()?)),
            Some(b'[') if matches!(self.src.get(self.pos + 1), Some(b'[' | b'=')) => Ok(Value::String(self.long_string()?)),
            Some(b'-' | b'.' | b'0'..=b'9') => self.number(),
            Some(_) => match self.identifier().as_deref() {
                Some("nil") => Ok(Value::Null),
                Some("true") => Ok(Value::Bool(true)),
                Some("false") => Ok(Value::Bool(false)),
                Some("inf") => Ok(Value::Null),
                _ => self.error("unexpected value"),
            },
            None => self.error("unexpected end of file"),
        }
    }

    fn number(&mut self) -> Result<Value, ParseError> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        if self.src[self.pos..].starts_with(b"0x") || self.src[self.pos..].starts_with(b"0X") {
            self.pos += 2;
            let hex_start = self.pos;
            while matches!(self.peek(), Some(b'0'..=b'9' | b'a'..=b'f' | b'A'..=b'F')) {
                self.pos += 1;
            }
            let digits = std::str::from_utf8(&self.src[hex_start..self.pos]).unwrap();
            let n = i64::from_str_radix(digits, 16).or_else(|_| self.error("bad number"))?;
            return Ok(Value::from(if self.src[start] == b'-' { -n } else { n }));
        }
        while matches!(self.peek(), Some(b'0'..=b'9' | b'.' | b'e' | b'E' | b'+' | b'-')) {
            // A '-' or '+' only belongs to the number right after an exponent.
            if matches!(self.peek(), Some(b'+' | b'-')) && !matches!(self.src[self.pos - 1], b'e' | b'E') {
                break;
            }
            self.pos += 1;
        }
        let text = std::str::from_utf8(&self.src[start..self.pos]).unwrap();
        if let Ok(n) = text.parse::<i64>() {
            return Ok(Value::from(n));
        }
        if text == "-inf" {
            return Ok(Value::Null);
        }
        match text.parse::<f64>().ok().and_then(Number::from_f64) {
            Some(n) => Ok(Value::Number(n)),
            None => self.error(format!("bad number '{text}'")),
        }
    }

    fn string(&mut self) -> Result<String, ParseError> {
        let quote = self.peek().unwrap();
        self.pos += 1;
        let mut out: Vec<u8> = Vec::new();
        loop {
            match self.peek() {
                None => return self.error("unterminated string"),
                Some(c) if c == quote => {
                    self.pos += 1;
                    break;
                }
                Some(b'\\') => {
                    self.pos += 1;
                    let Some(c) = self.peek() else { return self.error("unterminated string") };
                    self.pos += 1;
                    match c {
                        b'n' => out.push(b'\n'),
                        b't' => out.push(b'\t'),
                        b'r' => out.push(b'\r'),
                        b'a' => out.push(7),
                        b'b' => out.push(8),
                        b'f' => out.push(12),
                        b'v' => out.push(11),
                        b'\n' => out.push(b'\n'),
                        b'x' => {
                            let hex = self.src.get(self.pos..self.pos + 2).unwrap_or_default();
                            let byte = std::str::from_utf8(hex).ok().and_then(|h| u8::from_str_radix(h, 16).ok());
                            match byte {
                                Some(b) => {
                                    out.push(b);
                                    self.pos += 2;
                                }
                                None => return self.error("bad \\x escape"),
                            }
                        }
                        b'z' => {
                            while matches!(self.peek(), Some(b' ' | b'\t' | b'\r' | b'\n')) {
                                self.pos += 1;
                            }
                        }
                        b'0'..=b'9' => {
                            let mut n = (c - b'0') as u32;
                            for _ in 0..2 {
                                match self.peek() {
                                    Some(d @ b'0'..=b'9') => {
                                        n = n * 10 + (d - b'0') as u32;
                                        self.pos += 1;
                                    }
                                    _ => break,
                                }
                            }
                            if n > 255 {
                                return self.error("bad decimal escape");
                            }
                            out.push(n as u8);
                        }
                        other => out.push(other), // \\ \" \' and anything else
                    }
                }
                Some(c) => {
                    out.push(c);
                    self.pos += 1;
                }
            }
        }
        Ok(String::from_utf8_lossy(&out).into_owned())
    }

    fn long_string(&mut self) -> Result<String, ParseError> {
        self.pos += 1;
        let mut level = 0;
        while self.peek() == Some(b'=') {
            level += 1;
            self.pos += 1;
        }
        if self.peek() != Some(b'[') {
            return self.error("bad long string");
        }
        self.pos += 1;
        if self.peek() == Some(b'\n') {
            self.pos += 1;
        }
        let close = [b"]".to_vec(), vec![b'='; level], b"]".to_vec()].concat();
        match find(&self.src[self.pos..], &close) {
            Some(end) => {
                let text = String::from_utf8_lossy(&self.src[self.pos..self.pos + end]).into_owned();
                self.pos += end + close.len();
                Ok(text)
            }
            None => self.error("unterminated long string"),
        }
    }

    fn table(&mut self) -> Result<Value, ParseError> {
        self.expect(b'{')?;
        let mut entries: Vec<(Key, Value)> = Vec::new();
        let mut next_index = 1;
        loop {
            self.skip_space();
            match self.peek() {
                Some(b'}') => {
                    self.pos += 1;
                    break;
                }
                None => return self.error("unterminated table"),
                _ => {}
            }
            let key = if self.peek() == Some(b'[') && !matches!(self.src.get(self.pos + 1), Some(b'[' | b'=')) {
                self.pos += 1;
                let k = self.value()?;
                self.expect(b']')?;
                self.expect(b'=')?;
                match k {
                    Value::String(s) => Key::Name(s),
                    Value::Number(n) if n.as_i64().is_some() => Key::Index(n.as_i64().unwrap()),
                    Value::Number(n) => Key::Name(n.to_string()),
                    Value::Bool(b) => Key::Name(b.to_string()),
                    _ => return self.error("unsupported table key"),
                }
            } else {
                let save = self.pos;
                match self.identifier() {
                    Some(name) if { self.skip_space(); self.peek() == Some(b'=') } => {
                        self.pos += 1;
                        Key::Name(name)
                    }
                    _ => {
                        self.pos = save;
                        let k = Key::Index(next_index);
                        next_index += 1;
                        k
                    }
                }
            };
            let value = self.value()?;
            entries.push((key, value));
            self.skip_space();
            if matches!(self.peek(), Some(b',' | b';')) {
                self.pos += 1;
            }
        }
        Ok(to_json(entries))
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

// Tables whose keys are exactly 1..n become arrays; anything else an object.
fn to_json(entries: Vec<(Key, Value)>) -> Value {
    let mut indexed: BTreeMap<i64, Value> = BTreeMap::new();
    let mut named: Vec<(String, Value)> = Vec::new();
    for (key, value) in entries {
        if value.is_null() {
            continue;
        }
        match key {
            Key::Index(i) => {
                indexed.insert(i, value);
            }
            Key::Name(n) => named.push((n, value)),
        }
    }
    let is_sequence = named.is_empty() && indexed.keys().enumerate().all(|(i, k)| *k == i as i64 + 1);
    if is_sequence && !indexed.is_empty() {
        return Value::Array(indexed.into_values().collect());
    }
    let mut map = Map::new();
    for (k, v) in indexed {
        map.insert(k.to_string(), v);
    }
    for (k, v) in named {
        map.insert(k, v);
    }
    Value::Object(map)
}

/// Parses a saved-variables file into its top-level variables.
pub fn parse_saved_variables(text: &str) -> Result<Map<String, Value>, ParseError> {
    let mut parser = Parser { src: text.as_bytes(), pos: 0 };
    // Skip a UTF-8 byte order mark.
    if parser.src.starts_with(&[0xEF, 0xBB, 0xBF]) {
        parser.pos = 3;
    }
    let mut vars = Map::new();
    loop {
        parser.skip_space();
        if parser.peek().is_none() {
            break;
        }
        let Some(name) = parser.identifier() else { return parser.error("expected a variable name") };
        parser.expect(b'=')?;
        let value = parser.value()?;
        vars.insert(name, value);
    }
    Ok(vars)
}

/// Lua string literal for `s` (used to write Data.lua).
pub fn quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\0' => out.push_str("\\0"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_wow_saved_variables() {
        let text = r#"
BrocanteDB = {
["version"] = 1,
["settings"] = {
["vendorMarkup"] = 4.5,
["autoList"] = false,
},
["events"] = {
{
["id"] = 1,
["type"] = "listing_created",
["link"] = "|cff0070dd|Hitem:2589::|h[Tissu \"fin\"]|h|r",
}, -- [1]
{
["id"] = 2,
["ts"] = -3,
}, -- [2]
},
["empty"] = {
},
[12] = "x",
}
OtherDB = nil
Third = "a\\b\n\233t\195\169"
"#;
        let vars = parse_saved_variables(text).unwrap();
        assert_eq!(vars["BrocanteDB"]["version"], json!(1));
        assert_eq!(vars["BrocanteDB"]["settings"]["vendorMarkup"], json!(4.5));
        assert_eq!(vars["BrocanteDB"]["settings"]["autoList"], json!(false));
        assert_eq!(vars["BrocanteDB"]["events"][0]["link"], json!("|cff0070dd|Hitem:2589::|h[Tissu \"fin\"]|h|r"));
        assert_eq!(vars["BrocanteDB"]["events"][1]["ts"], json!(-3));
        assert_eq!(vars["BrocanteDB"]["empty"], json!({}));
        assert_eq!(vars["BrocanteDB"]["12"], json!("x"));
        assert_eq!(vars["OtherDB"], Value::Null);
        assert_eq!(vars["Third"], json!("a\\b\n\u{fffd}té"));
    }

    #[test]
    fn non_sequential_keys_make_an_object() {
        let vars = parse_saved_variables("X = { [2] = 1, [3] = 2 }\nY = { 1, 2, 3 }").unwrap();
        assert_eq!(vars["X"], json!({"2": 1, "3": 2}));
        assert_eq!(vars["Y"], json!([1, 2, 3]));
    }

    #[test]
    fn reports_errors_with_a_line_number() {
        let err = parse_saved_variables("X = {\n[\"a\"] = \n}").unwrap_err();
        assert_eq!(err.line, 3);
    }

    #[test]
    fn quotes_round_trip() {
        let original = "a \"b\" \\ c\nd |Hitem:1|h[é]|h";
        let vars = parse_saved_variables(&format!("S = {}", quote(original))).unwrap();
        assert_eq!(vars["S"], json!(original));
    }
}
