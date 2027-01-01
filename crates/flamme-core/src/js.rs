//! JavaScript object semantics for the artifact IR.
//!
//! Every `Record<string, T>` in the TypeScript IR is a JavaScript object, and the
//! emitted bytes depend on the order its keys are visited in. That order is not
//! insertion order for integer-like keys: an object literal / assignment puts
//! array-index keys (`"0"`, `"1"`, …) first, in ascending numeric order, and the
//! remaining keys after them in insertion order. The emitter and the manifest
//! writer iterate some of these records without sorting them, so the port has to
//! reproduce that rule exactly or the bytes drift on a document whose input
//! defaults or selection keys look numeric.
//!
//! [`JsObject`] does that: `iter()` and `keys()` yield JavaScript's own-key order,
//! `insert` keeps the last value for a repeated key while keeping the key's
//! original position (JavaScript assignment semantics).

use std::collections::HashMap;

use serde::de::{MapAccess, Visitor};
use serde::ser::SerializeMap;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// True for a string that JavaScript treats as an array index key: a canonical
/// unsigned 32-bit integer below `2^32 - 1`.
fn is_index_key(key: &str) -> bool {
    let bytes = key.as_bytes();
    if bytes.is_empty() || bytes.len() > 10 {
        return false;
    }
    if bytes[0] == b'0' && bytes.len() > 1 {
        return false;
    }
    if !bytes.iter().all(u8::is_ascii_digit) {
        return false;
    }
    !(bytes.len() == 10 && key >= "4294967295")
}

/// An insertion-ordered map with JavaScript object key ordering.
#[derive(Clone, Debug)]
pub struct JsObject<V> {
    entries: Vec<(String, V)>,
    /// Box the index so small selections carry only a pointer alongside their entries.
    index: Option<Box<HashMap<String, usize>>>,
}

impl<V> Default for JsObject<V> {
    fn default() -> Self {
        Self::new()
    }
}

impl<V> JsObject<V> {
    /// An empty map.
    pub fn new() -> Self {
        Self {
            entries: Vec::new(),
            index: None,
        }
    }

    /// Number of keys.
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    /// True when no key is present.
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    fn position(&self, key: &str) -> Option<usize> {
        match &self.index {
            Some(index) => index.get(key).copied(),
            None => self.entries.iter().position(|(name, _)| name == key),
        }
    }

    /// The stored value for `key`.
    pub fn get(&self, key: &str) -> Option<&V> {
        self.position(key).map(|position| &self.entries[position].1)
    }

    /// Mutable access to the stored value for `key`.
    pub fn get_mut(&mut self, key: &str) -> Option<&mut V> {
        self.position(key)
            .map(|position| &mut self.entries[position].1)
    }

    /// True when `key` is present.
    pub fn contains_key(&self, key: &str) -> bool {
        self.position(key).is_some()
    }

    /// Assigns `key`, keeping an existing key's position (JavaScript semantics).
    pub fn insert(&mut self, key: impl Into<String>, value: V) {
        let key = key.into();
        if let Some(position) = self.position(&key) {
            self.entries[position].1 = value;
            return;
        }
        if let Some(index) = &mut self.index {
            index.insert(key.clone(), self.entries.len());
        } else if self.entries.len() == 8 {
            let mut index = HashMap::with_capacity(self.entries.len() + 1);
            for (position, (name, _)) in self.entries.iter().enumerate() {
                index.insert(name.clone(), position);
            }
            index.insert(key.clone(), self.entries.len());
            self.index = Some(Box::new(index));
        }
        self.entries.push((key, value));
    }

    /// Every key in JavaScript own-key order: index keys ascending, then the rest
    /// in insertion order.
    pub fn keys(&self) -> Vec<&str> {
        self.iter().map(|(key, _)| key).collect()
    }

    /// Every entry in JavaScript own-key order.
    pub fn iter(&self) -> impl Iterator<Item = (&str, &V)> {
        let mut indices: Vec<_> = self
            .entries
            .iter()
            .filter(|(key, _)| is_index_key(key))
            .collect();
        indices.sort_by_key(|(key, _)| key.parse::<u32>().unwrap_or(0));
        let rest = self.entries.iter().filter(|(key, _)| !is_index_key(key));
        indices
            .into_iter()
            .chain(rest)
            .map(|(key, value)| (key.as_str(), value))
    }

    /// Every value in JavaScript own-key order.
    pub fn values(&self) -> impl Iterator<Item = &V> {
        self.iter().map(|(_, value)| value)
    }

    /// Mutable values in insertion order.
    pub(crate) fn values_mut(&mut self) -> impl Iterator<Item = &mut V> {
        self.entries.iter_mut().map(|(_, value)| value)
    }

    /// Every entry in insertion order, without reordering.
    pub fn insertion_order(&self) -> impl Iterator<Item = (&str, &V)> {
        self.entries
            .iter()
            .map(|(key, value)| (key.as_str(), value))
    }

    /// Builds from an iterator of pairs, later duplicates winning in place.
    pub fn from_pairs(pairs: impl IntoIterator<Item = (String, V)>) -> Self {
        let mut object = Self::new();
        for (key, value) in pairs {
            object.insert(key, value);
        }
        object
    }
}

impl<V: PartialEq> PartialEq for JsObject<V> {
    /// Equality is order-insensitive, like a plain record comparison would be if
    /// it compared key sets; the ported code never compares two records for order.
    fn eq(&self, other: &Self) -> bool {
        if self.len() != other.len() {
            return false;
        }
        self.entries
            .iter()
            .all(|(key, value)| other.get(key) == Some(value))
    }
}

impl<V: Eq> Eq for JsObject<V> {}

impl<V: Serialize> Serialize for JsObject<V> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(Some(self.len()))?;
        for (key, value) in self.iter() {
            map.serialize_entry(key, value)?;
        }
        map.end()
    }
}

impl<'de, V: Deserialize<'de>> Deserialize<'de> for JsObject<V> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct ObjectVisitor<V>(std::marker::PhantomData<V>);

        impl<'de, V: Deserialize<'de>> Visitor<'de> for ObjectVisitor<V> {
            type Value = JsObject<V>;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("a map")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut access: A) -> Result<Self::Value, A::Error> {
                let mut object = JsObject::new();
                while let Some((key, value)) = access.next_entry::<String, V>()? {
                    object.insert(key, value);
                }
                Ok(object)
            }
        }

        deserializer.deserialize_map(ObjectVisitor(std::marker::PhantomData))
    }
}

/// Deserializes a value that may be absent as an empty map.
pub fn de_object<'de, D, V>(deserializer: D) -> Result<JsObject<V>, D::Error>
where
    D: Deserializer<'de>,
    V: Deserialize<'de>,
{
    let value = Option::<JsObject<V>>::deserialize(deserializer)?;
    Ok(value.unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_and_overwrites_every_key_at_every_size() {
        for size in 0..20 {
            let mut object = JsObject::new();
            for number in 0..size {
                object.insert(format!("key{number}"), number);
            }
            for number in 0..size {
                object.insert(format!("key{number}"), number + 100);
            }
            let expected: Vec<_> = (0..size)
                .map(|number| (format!("key{number}"), number + 100))
                .collect();
            let copy = object.clone();
            let entries: Vec<_> = copy
                .iter()
                .map(|(key, value)| (key.to_string(), *value))
                .collect();
            assert_eq!(entries, expected);
            for (key, value) in &expected {
                assert_eq!(copy.get(key), Some(value));
            }
            assert!(!copy.contains_key("missing"));
        }
    }
}
