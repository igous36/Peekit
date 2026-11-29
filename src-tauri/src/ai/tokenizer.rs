//! SigLIP 2 的分词（Gemma 的 BPE 词表，256000 个词、58 万条合并规则），对照 tokenizer.json 的设置：
//!
//! - 规范化：空格换成 “▁”（不在开头补 “▁”）；之后整句当一个词（按空格切分的那一步在换掉空格后切不出东西）
//! - BPE：先按字拆，词表里没有的字拆成 UTF-8 字节（<0xE4> 这种），再反复合并排名最靠前的相邻一对（并列取最左边）
//! - 末尾补 <eos>（1），用 <pad>（0）补齐到 64 个；超长时留 63 个再补 <eos>
//!
//! 搜索词先转小写（SigLIP 2 训练时文字是小写的）。没有处理“特殊词”（<start_of_turn> 这类），搜索词里不会有。
//! 和 transformers.js 的结果逐个对照过（见下面被 #[ignore] 的测试）。

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;

pub const MAX_LEN: usize = 64;
const PAD: i64 = 0;
const EOS: i64 = 1;
const UNK: u32 = 3;
/// 输入太长时先截一截（64 个词元用不了这么多字），免得 O(n²) 的合并在超长文字上慢
const MAX_CHARS: usize = 400;

pub struct Tokenizer {
    vocab: HashMap<String, u32>,
    /// (左, 右) → (排名, 合并后的词)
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

/// 合并规则有两种写法：["a", "b"] 或 "a b"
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

    /// 一句话 → 64 个词元的编号（模型的 input_ids）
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
                // 词表里没有的字：拆成 UTF-8 字节
                None => syms.extend(s.bytes().map(|b| self.bytes[b as usize])),
            }
        }
        loop {
            // 排名最靠前的一对（并列时取最左边）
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

    /// 一个小词表：a b c ab abc ▁，外加两个字节词
    fn tiny() -> Tokenizer {
        let mut vocab = HashMap::new();
        for (i, s) in ["<pad>", "<eos>", "<bos>", "<unk>", "a", "b", "c", "ab", "bc", "abc", "\u{2581}", "<0xE4>", "<0xB8>", "<0x80>"]
            .iter()
            .enumerate()
        {
            vocab.insert(s.to_string(), i as u32);
        }
        // bc 排在 ab 前面：abc 应该先合成 a + bc，但没有 a+bc 的规则……所以再看 ab + c
        let merges = [("b", "c"), ("a", "b"), ("ab", "c")].map(|(a, b)| (a.to_string(), b.to_string()));
        Tokenizer::from_parts(vocab, merges.into_iter())
    }

    #[test]
    fn merges_by_rank_and_pads() {
        let t = tiny();
        // "abc"：先合 b+c（排名 0）→ a, bc；a+bc 没有规则，停
        let ids = t.encode("abc");
        assert_eq!(&ids[..3], &[4, 8, 1]);
        assert!(ids[3..].iter().all(|&x| x == 0));
        // "ab c"：空格换成 ▁；a+b → ab；ab+▁ 没有规则
        assert_eq!(&t.encode("AB C")[..5], &[7, 10, 6, 1, 0]);
    }

    #[test]
    fn unknown_chars_fall_back_to_bytes() {
        let t = tiny();
        // “一” = E4 B8 80
        assert_eq!(&t.encode("一")[..4], &[11, 12, 13, 1]);
    }

    #[test]
    fn long_text_keeps_63_then_eos() {
        let t = tiny();
        let ids = t.encode(&"c".repeat(200));
        assert_eq!(ids[62], 6);
        assert_eq!(ids[63], 1);
    }

    /// 和 transformers.js 逐个对照（要本地有模型文件）：
    /// PEEKIT_AI_DIR=<模型目录> cargo test -- --ignored ai::
    #[test]
    #[ignore]
    fn matches_transformers_js() {
        let dir = std::env::var("PEEKIT_AI_DIR").expect("设 PEEKIT_AI_DIR");
        let t = Tokenizer::load(&Path::new(&dir).join("siglip2-tokenizer.json")).unwrap();
        let refs: Vec<(String, Vec<i64>)> =
            serde_json::from_slice(&std::fs::read(Path::new(&dir).join("reference-tokens.json")).unwrap()).unwrap();
        for (text, want) in refs {
            let got = t.encode(&text).to_vec();
            // 超长时 transformers.js 是先补 <eos> 再截断（<eos> 被截掉）；Python 的 tokenizers 是留 63 个再补 <eos>，
            // 这里跟 Python 的。这种情况只比前 63 个
            if !want.contains(&EOS) {
                assert_eq!(got[..MAX_LEN - 1], want[..MAX_LEN - 1], "分词不一致：{text}");
                assert_eq!(got[MAX_LEN - 1], EOS);
                continue;
            }
            assert_eq!(got, want, "分词不一致：{text}");
        }
    }
}
