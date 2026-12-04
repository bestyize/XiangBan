#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    pub const fn new(x: f64, y: f64, w: f64, h: f64) -> Self {
        Self { x, y, w, h }
    }

    pub fn contains_point(self, x: f64, y: f64) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.w && y < self.y + self.h
    }

    pub fn overlap(self, other: Self) -> f64 {
        ((self.x + self.w).min(other.x + other.w) - self.x.max(other.x)).max(0.)
            * ((self.y + self.h).min(other.y + other.h) - self.y.max(other.y)).max(0.)
    }

    pub fn fit(self, area: Self) -> Self {
        let w = self.w.max(1.).min(area.w);
        let h = self.h.max(1.).min(area.h);
        Self::new(
            self.x.clamp(area.x, area.x + (area.w - w)),
            self.y.clamp(area.y, area.y + (area.h - h)),
            w,
            h,
        )
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Display {
    pub bounds: Rect,
    pub area: Rect,
    // Native units per logical unit. AppKit's global geometry is already in points.
    pub scale: f64,
}

pub(crate) fn display_for_frame(displays: &[Display], source: Rect) -> Option<Display> {
    displays
        .iter()
        .copied()
        .filter(|d| d.bounds.overlap(source) > 0.)
        .max_by(|a, b| {
            a.bounds
                .overlap(source)
                .total_cmp(&b.bounds.overlap(source))
        })
}

pub(crate) fn place(frame: Rect, saved: Option<Rect>, display: Display) -> Rect {
    let area = display.area;
    let r = saved
        .filter(|r| r.w > 0. && r.h > 0. && display.bounds.contains_point(r.x, r.y))
        .unwrap_or_else(|| {
            Rect::new(
                area.x + (area.w - frame.w) / 2.,
                area.y + (area.h - frame.h) / 2.,
                frame.w,
                frame.h,
            )
        });
    r.fit(area)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LEFT: Display = Display {
        bounds: Rect::new(-1920., 0., 1920., 1080.),
        area: Rect::new(-1920., 24., 1920., 1016.),
        scale: 1.,
    };
    const RIGHT: Display = Display {
        bounds: Rect::new(0., 0., 2880., 1800.),
        area: Rect::new(0., 48., 2880., 1704.),
        scale: 2.,
    };

    #[test]
    fn opener_display_wins_over_seam_overlapping_saved_window_in_either_order() {
        let opener = Rect::new(-1200., 60., 850., 700.);
        let saved = Rect::new(-100., 80., 940., 700.);
        for displays in [[RIGHT, LEFT], [LEFT, RIGHT]] {
            let selected = display_for_frame(&displays, opener).unwrap();
            assert_eq!(selected, LEFT);
            assert_eq!(
                place(saved, Some(saved), selected),
                Rect::new(-940., 80., 940., 700.)
            );
        }
    }

    #[test]
    fn cold_and_reused_other_display_frames_center_on_opener() {
        let old = Rect::new(30., 80., 940., 700.);
        let expected = Rect::new(-1430., 182., 940., 700.);
        assert_eq!(place(old, None, LEFT), expected);
        assert_eq!(place(old, Some(old), LEFT), expected);
    }

    #[test]
    fn removed_display_and_small_work_area() {
        let old = Rect::new(-800., 600., 1280., 800.);
        assert!(display_for_frame(&[RIGHT], Rect::new(-800., 50., 600., 800.)).is_none());
        let above = Display {
            bounds: Rect::new(0., -500., 640., 500.),
            area: Rect::new(0., -480., 600., 460.),
            scale: 1.,
        };
        assert_eq!(place(old, Some(old), above), above.area);
    }

    #[test]
    fn dock_and_menu_bar_fit_an_oversized_window() {
        let area = Rect::new(-1440., 30., 1440., 800.);
        assert_eq!(Rect::new(-200., -50., 1600., 1200.).fit(area), area);
    }

    #[test]
    fn fit_never_rescales_global_origin_at_mixed_dpi() {
        let frame = Rect::new(2700., 1400., 1000., 700.);
        assert_eq!(
            place(frame, Some(frame), RIGHT),
            Rect::new(1880., 1052., 1000., 700.)
        );
    }
}
