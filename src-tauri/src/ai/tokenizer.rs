// SigLIP 2 BPE tokenizer

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;

pub const MAX_LEN: usize = 64;
const PAD: i64 = 0;
const EOS: i64 = 1;
const UNK: u32 = 3;
const MAX_CHARS: usize = 400;

pub struct Tokenizer {
    vocab: HashMap<String, u32>,
    merges: HashMap<(u32, u32), (u32, u32)>,
    bytes: [u32; 256],
}

#[derive(Deserialize)]
struct File {
    model: Model,
}

#[derive(Deserialize)]
struct Model {
    vocab: HashMap<String, u32>,
    merges: Vec<Merge>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Merge {
    Pair(String, String),
    Joined(String),
}

impl Tokenizer {
    pub fn load(path: &Path) -> Result<Self, String> {
        let raw = std::fs::read(path).map_err(|e| format!("读分词文件失败：{e}"))?;
        let file: File = serde_json::from_slice(&raw).map_err(|e| format!("分词文件格式不对：{e}"))?;
        Ok(Self::from_parts(file.model.vocab, file.model.merges.into_iter().map(|m| match m {
            Merge::Pair(a, b) => (a, b),
            Merge::Joined(s) => {
                let (a, b) = s.split_once(' ').unwrap_or((s.as_str(), ""));
                (a.to_string(), b.to_string())
            }
        })))
    }

    fn from_parts(vocab: HashMap<String, u32>, merges: impl Iterator<Item = (String, String)>) -> Self {
        let mut table = HashMap::new();
        for (rank, (a, b)) in merges.enumerate() {
            let (Some(&l), Some(&r), Some(&m)) = (vocab.get(&a), vocab.get(&b), vocab.get(&format!("{a}{b}"))) else {
                continue;
            };
            table.entry((l, r)).or_insert((rank as u32, m));
        }
        let mut bytes = [UNK; 256];
        for (b, slot) in bytes.iter_mut().enumerate() {
            if let Some(&id) = vocab.get(&format!("<0x{b:02X}>")) {
                *slot = id;
            }
        }
        Tokenizer { vocab, merges: table, bytes }
    }

    pub fn encode(&self, text: &str) -> [i64; MAX_LEN] {
        let text: String = text.to_lowercase().chars().take(MAX_CHARS).collect();
        let normalized = text.replace(' ', "\u{2581}");
        let ids = self.bpe(&normalized);
        let mut out = [PAD; MAX_LEN];
        let n = ids.len().min(MAX_LEN - 1);
        for (slot, id) in out.iter_mut().zip(&ids[..n]) {
            *slot = *id as i64;
        }
        out[n] = EOS;
        out
    }

    fn bpe(&self, word: &str) -> Vec<u32> {
        let mut syms: Vec<u32> = Vec::with_capacity(word.len());
        let mut buf = [0u8; 4];
        for c in word.chars() {
            let s = c.encode_utf8(&mut buf);
            match self.vocab.get(&*s) {
                Some(&id) => syms.push(id),
                None => syms.extend(s.bytes().map(|b| self.bytes[b as usize])),
            }
        }
        loop {
            let mut best: Option<(u32, usize, u32)> = None;
            for i in 0..syms.len().saturating_sub(1) {
                if let Some(&(rank, merged)) = self.merges.get(&(syms[i], syms[i + 1])) {
                    if best.map_or(true, |(r, _, _)| rank < r) {
                        best = Some((rank, i, merged));
                    }
                }
            }
            let Some((_, i, merged)) = best else { break };
            syms[i] = merged;
            syms.remove(i + 1);
        }
        syms
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tiny() -> Tokenizer {
        let mut vocab = HashMap::new();
        for (i, s) in ["<pad>", "<eos>", "<bos>", "<unk>", "a", "b", "c", "ab", "bc", "abc", "\u{2581}", "<0xE4>", "<0xB8>", "<0x80>"]
            .iter()
            .enumerate()
        {
            vocab.insert(s.to_string(), i as u32);
        }
        let merges = [("b", "c"), ("a", "b"), ("ab", "c")].map(|(a, b)| (a.to_string(), b.to_string()));
        Tokenizer::from_parts(vocab, merges.into_iter())
    }

    #[test]
    fn merges_by_rank_and_pads() {
        let t = tiny();
        let ids = t.encode("abc");
        assert_eq!(&ids[..3], &[4, 8, 1]);
        assert!(ids[3..].iter().all(|&x| x == 0));
        assert_eq!(&t.encode("AB C")[..5], &[7, 10, 6, 1, 0]);
    }

    #[test]
    fn unknown_chars_fall_back_to_bytes() {
        let t = tiny();
        assert_eq!(&t.encode("一")[..4], &[11, 12, 13, 1]);
    }

    #[test]
    fn long_text_keeps_63_then_eos() {
        let t = tiny();
        let ids = t.encode(&"c".repeat(200));
        assert_eq!(ids[62], 6);
        assert_eq!(ids[63], 1);
    }

    #[test]
    #[ignore]
    fn matches_transformers_js() {
        let dir = std::env::var("PEEKIT_AI_DIR").expect("设 PEEKIT_AI_DIR");
        let t = Tokenizer::load(&Path::new(&dir).join("siglip2-tokenizer.json")).unwrap();
        let refs: Vec<(String, Vec<i64>)> =
            serde_json::from_slice(&std::fs::read(Path::new(&dir).join("reference-tokens.json")).unwrap()).unwrap();
        for (text, want) in refs {
            let got = t.encode(&text).to_vec();
            if !want.contains(&EOS) {
                assert_eq!(got[..MAX_LEN - 1], want[..MAX_LEN - 1], "分词不一致：{text}");
                assert_eq!(got[MAX_LEN - 1], EOS);
                continue;
            }
            assert_eq!(got, want, "分词不一致：{text}");
        }
    }
}
