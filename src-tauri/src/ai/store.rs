//! 向量索引：一个二进制文件，开头 "PKAI" + 版本 + 维数，后面一条条记录（8 字节的键 + 768 个 f32）。
//! 键和缩略图缓存同一个（路径 + 修改时间 + 大小，thumbs::cache_key），原图改了键就变，旧记录自然不再用。
//! 新算的向量追加到文件末尾；加载时同一个键后面的覆盖前面的，重复太多时整个重写一遍。
//! 1000 幅约 3MB，全部放在内存里，搜索时逐个点乘。

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

const MAGIC: &[u8; 4] = b"PKAI";
const VERSION: u32 = 1;

pub struct Store {
    path: PathBuf,
    dim: usize,
    index: HashMap<u64, usize>,
    data: Vec<f32>,
    file: Option<BufWriter<File>>,
}

impl Store {
    /// 读索引文件；没有或者格式不对就从空的开始（格式不对的旧文件会被重写）
    pub fn open(path: &Path, dim: usize) -> Self {
        let mut s = Store { path: path.to_path_buf(), dim, index: HashMap::new(), data: Vec::new(), file: None };
        let mut stale = 0usize;
        let mut ok = false;
        if let Ok(raw) = std::fs::read(path) {
            if raw.len() >= 12 && &raw[..4] == MAGIC && u32_at(&raw, 4) == VERSION && u32_at(&raw, 8) as usize == dim {
                ok = true;
                let rec = 8 + dim * 4;
                for chunk in raw[12..].chunks_exact(rec) {
                    let key = u64::from_le_bytes(chunk[..8].try_into().unwrap());
                    let v: Vec<f32> = chunk[8..].chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
                    if s.index.contains_key(&key) {
                        stale += 1;
                    }
                    s.put(key, &v);
                }
            }
        }
        if !ok || stale > s.len() / 4 {
            let _ = s.rewrite();
        }
        s
    }

    pub fn len(&self) -> usize {
        self.index.len()
    }

    pub fn has(&self, key: u64) -> bool {
        self.index.contains_key(&key)
    }

    pub fn get(&self, key: u64) -> Option<&[f32]> {
        self.index.get(&key).map(|&i| &self.data[i * self.dim..(i + 1) * self.dim])
    }

    fn put(&mut self, key: u64, v: &[f32]) {
        match self.index.get(&key) {
            Some(&i) => self.data[i * self.dim..(i + 1) * self.dim].copy_from_slice(v),
            None => {
                self.index.insert(key, self.data.len() / self.dim);
                self.data.extend_from_slice(v);
            }
        }
    }

    /// 存一条，并追加到文件
    pub fn insert(&mut self, key: u64, v: &[f32]) -> Result<(), String> {
        if v.len() != self.dim {
            return Err("向量维数不对".into());
        }
        self.put(key, v);
        if self.file.is_none() {
            let f = OpenOptions::new().append(true).create(true).open(&self.path).map_err(|e| e.to_string())?;
            self.file = Some(BufWriter::new(f));
        }
        let w = self.file.as_mut().unwrap();
        w.write_all(&key.to_le_bytes()).map_err(|e| e.to_string())?;
        for x in v {
            w.write_all(&x.to_le_bytes()).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// 把缓冲的写进磁盘（每批算完调一次）
    pub fn flush(&mut self) {
        if let Some(w) = self.file.as_mut() {
            let _ = w.flush();
        }
    }

    fn rewrite(&mut self) -> Result<(), String> {
        self.file = None;
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let tmp = self.path.with_extension("tmp");
        {
            let mut w = BufWriter::new(File::create(&tmp).map_err(|e| e.to_string())?);
            w.write_all(MAGIC).map_err(|e| e.to_string())?;
            w.write_all(&VERSION.to_le_bytes()).map_err(|e| e.to_string())?;
            w.write_all(&(self.dim as u32).to_le_bytes()).map_err(|e| e.to_string())?;
            for (&key, &i) in &self.index {
                w.write_all(&key.to_le_bytes()).map_err(|e| e.to_string())?;
                for x in &self.data[i * self.dim..(i + 1) * self.dim] {
                    w.write_all(&x.to_le_bytes()).map_err(|e| e.to_string())?;
                }
            }
            w.flush().map_err(|e| e.to_string())?;
        }
        std::fs::rename(&tmp, &self.path).map_err(|e| e.to_string())
    }

    /// 在 keys（范围里的作品，按顺序）里找和 q 最像的 k 个：(在 keys 里的序号, 分数)，分数从高到低
    pub fn top(&self, keys: &[u64], q: &[f32], k: usize, skip: Option<u64>) -> Vec<(usize, f32)> {
        let mut hits: Vec<(usize, f32)> = keys
            .iter()
            .enumerate()
            .filter(|(_, key)| Some(**key) != skip)
            .filter_map(|(i, key)| self.get(*key).map(|v| (i, dot(v, q))))
            .collect();
        hits.sort_by(|a, b| b.1.total_cmp(&a.1));
        hits.truncate(k);
        hits
    }
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
}

pub fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("peekit-ai-test-{}-{name}.bin", std::process::id()));
        let _ = std::fs::remove_file(&p);
        p
    }

    #[test]
    fn saves_and_reloads_last_write_wins() {
        let p = tmp("reload");
        {
            let mut s = Store::open(&p, 3);
            s.insert(1, &[1.0, 0.0, 0.0]).unwrap();
            s.insert(2, &[0.0, 1.0, 0.0]).unwrap();
            s.insert(1, &[0.0, 0.0, 1.0]).unwrap();
            s.flush();
        }
        let s = Store::open(&p, 3);
        assert_eq!(s.len(), 2);
        assert_eq!(s.get(1), Some(&[0.0, 0.0, 1.0][..]));
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn wrong_dim_starts_empty() {
        let p = tmp("dim");
        {
            let mut s = Store::open(&p, 3);
            s.insert(1, &[1.0, 0.0, 0.0]).unwrap();
            s.flush();
        }
        assert_eq!(Store::open(&p, 4).len(), 0);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn top_ranks_within_keys_and_skips() {
        let p = tmp("top");
        let mut s = Store::open(&p, 2);
        s.insert(10, &[1.0, 0.0]).unwrap();
        s.insert(11, &[0.6, 0.8]).unwrap();
        s.insert(12, &[0.0, 1.0]).unwrap();
        // 13 没有向量：跳过
        let hits = s.top(&[12, 13, 10, 11], &[1.0, 0.0], 5, None);
        assert_eq!(hits.iter().map(|h| h.0).collect::<Vec<_>>(), vec![2, 3, 0]);
        let hits = s.top(&[12, 10, 11], &[1.0, 0.0], 1, Some(10));
        assert_eq!(hits[0].0, 2);
        drop(s);
        let _ = std::fs::remove_file(&p);
    }
}
