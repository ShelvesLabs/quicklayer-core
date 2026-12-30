//! JSON text written the way the files have always had it: no spaces, numbers as Python writes
//! them, and, for the values, every character past ASCII escaped.

use std::io::{self, Write};

use serde::Serialize;
use serde_json::Value;
use serde_json::ser::{CharEscape, Formatter, Serializer};

struct Compact {
    ascii: bool,
}

impl Formatter for Compact {
    fn write_f64<W: ?Sized + Write>(&mut self, out: &mut W, value: f64) -> io::Result<()> {
        out.write_all(float_text(value).as_bytes())
    }

    fn write_string_fragment<W: ?Sized + Write>(
        &mut self,
        out: &mut W,
        text: &str,
    ) -> io::Result<()> {
        if !self.ascii || text.is_ascii() {
            return out.write_all(text.as_bytes());
        }
        text.chars().try_for_each(|c| write_char(out, c))
    }

    fn write_char_escape<W: ?Sized + Write>(
        &mut self,
        out: &mut W,
        escape: CharEscape,
    ) -> io::Result<()> {
        let text = match escape {
            CharEscape::Quote => "\\\"",
            CharEscape::ReverseSolidus => "\\\\",
            CharEscape::Solidus => "/",
            CharEscape::Backspace => "\\b",
            CharEscape::FormFeed => "\\f",
            CharEscape::LineFeed => "\\n",
            CharEscape::CarriageReturn => "\\r",
            CharEscape::Tab => "\\t",
            CharEscape::AsciiControl(byte) => return write!(out, "\\u{byte:04x}"),
        };
        out.write_all(text.as_bytes())
    }
}

fn write_char<W: ?Sized + Write>(out: &mut W, c: char) -> io::Result<()> {
    if c.is_ascii() {
        return out.write_all(&[c as u8]);
    }
    let mut units = [0u16; 2];
    c.encode_utf16(&mut units)
        .iter()
        .try_for_each(|unit| write!(out, "\\u{unit:04x}"))
}

/// A finite number as Python's `repr` writes it: the shortest digits, a fraction always, and an
/// exponent with a sign and two digits below 1e-4 and from 1e16 on.
pub fn float_text(value: f64) -> String {
    let scientific = format!("{value:e}");
    let (mantissa, exponent) = scientific.split_once('e').unwrap_or((&scientific, "0"));
    let exponent: i32 = exponent.parse().unwrap_or(0);
    if (-4..16).contains(&exponent) {
        return fixed(value);
    }
    let sign = if exponent < 0 { '-' } else { '+' };
    format!("{mantissa}e{sign}{:02}", exponent.abs())
}

fn fixed(value: f64) -> String {
    let text = format!("{value}");
    if text.contains('.') {
        text
    } else {
        format!("{text}.0")
    }
}

fn written(value: &Value, ascii: bool) -> String {
    let mut out = Vec::new();
    let mut serializer = Serializer::with_formatter(&mut out, Compact { ascii });
    // A `Value` always serializes; its strings are valid UTF-8.
    let _ = value.serialize(&mut serializer);
    String::from_utf8(out).unwrap_or_default()
}

/// The compact text with every character past ASCII escaped.
pub fn ascii(value: &Value) -> String {
    written(value, true)
}

/// The compact text with the characters as they are.
pub fn plain(value: &Value) -> String {
    written(value, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn writes_numbers_as_python_does() {
        let cases = [
            (1.0, "1.0"),
            (0.1, "0.1"),
            (1e16, "1e+16"),
            (1.5e300, "1.5e+300"),
            (1e-5, "1e-05"),
            (0.0001, "0.0001"),
            (123456789012345.6, "123456789012345.6"),
            (-2.5, "-2.5"),
        ];
        for (value, text) in cases {
            assert_eq!(float_text(value), text, "{value}");
        }
    }

    #[test]
    fn escapes_past_ascii_only_when_asked() {
        let value = json!({"a": "é😀\n\u{1}", "b": [1, 2.5]});
        let escaped = "{\"a\":\"\\u00e9\\ud83d\\ude00\\n\\u0001\",\"b\":[1,2.5]}";
        assert_eq!(ascii(&value), escaped);
        assert_eq!(plain(&value), "{\"a\":\"é😀\\n\\u0001\",\"b\":[1,2.5]}");
    }
}
