// Enumerate installed local system font families

use std::collections::BTreeSet;

#[cfg(windows)]
pub fn enumerate_system_fonts() -> Vec<String> {
    use windows_sys::Win32::Graphics::Gdi::{
        EnumFontFamiliesExW, GetDC, ReleaseDC, DEFAULT_CHARSET, LOGFONTW, TEXTMETRICW,
    };

    unsafe extern "system" fn enum_proc(
        lpelfe: *const LOGFONTW,
        _lpntme: *const TEXTMETRICW,
        _font_type: u32,
        lparam: isize,
    ) -> i32 {
        if lpelfe.is_null() || lparam == 0 {
            return 1;
        }
        let face = &(*lpelfe).lfFaceName;
        let len = face.iter().position(|&c| c == 0).unwrap_or(face.len());
        let name = String::from_utf16_lossy(&face[..len]).trim().to_string();
        if !name.is_empty() && !name.starts_with('@') {
            let set = &mut *(lparam as *mut BTreeSet<String>);
            set.insert(name);
        }
        1
    }

    let mut set = BTreeSet::<String>::new();
    unsafe {
        let hdc = GetDC(std::ptr::null_mut());
        if !hdc.is_null() {
            let mut lf: LOGFONTW = std::mem::zeroed();
            lf.lfCharSet = DEFAULT_CHARSET as u8;
            EnumFontFamiliesExW(hdc, &lf, Some(enum_proc), &mut set as *mut _ as isize, 0);
            ReleaseDC(std::ptr::null_mut(), hdc);
        }
    }
    sort_font_names(set)
}

#[cfg(not(windows))]
pub fn enumerate_system_fonts() -> Vec<String> {
    Vec::new()
}

fn sort_font_names(set: BTreeSet<String>) -> Vec<String> {
    let mut out: Vec<String> = set.into_iter().collect();
    out.sort_by(|a, b| {
        a.to_lowercase()
            .cmp(&b.to_lowercase())
            .then_with(|| a.cmp(b))
    });
    out
}

#[tauri::command]
pub async fn list_system_fonts() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(enumerate_system_fonts)
        .await
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_case_insensitively_and_deduplicates() {
        let mut set = BTreeSet::new();
        set.insert("georgia".to_string());
        set.insert("Arial".to_string());
        set.insert("微软雅黑".to_string());
        set.insert("Arial".to_string());
        assert_eq!(
            sort_font_names(set),
            vec!["Arial", "georgia", "微软雅黑"]
        );
    }

    #[cfg(windows)]
    #[test]
    fn enumerates_local_windows_fonts_without_vertical_aliases() {
        let fonts = enumerate_system_fonts();
        assert!(!fonts.is_empty(), "expected installed Windows fonts");
        assert!(fonts.iter().all(|f| !f.is_empty() && !f.starts_with('@')));
    }
}
