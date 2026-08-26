//! Application state: the grade, the viewer, the LUT and the match group.
//!
//! Deliberately free of winit and wgpu types so it can be unit tested without a
//! window or a GPU. `main.rs` owns the platform plumbing and does nothing but
//! drive this.

use easycolor_core::color::GradeParams;
use easycolor_core::lut::{Lut3d, LutError};
use easycolor_core::shotmatch::{match_grade, ImageStats, MatchGroup, MatchStrength};

use crate::media::FrameSource;
use crate::render::ViewState;

/// Stride used when measuring a frame for shot matching.
///
/// A 4K frame is 8.3M pixels and the statistics converge long before that.
/// Every 16th pixel still leaves half a million samples, which is far more than
/// enough and keeps measurement off the interactive path.
pub const STATS_STRIDE: u32 = 16;

/// One step on the undo stack.
#[derive(Debug, Clone)]
pub struct HistoryEntry {
    /// Shown in the history panel; read by tests today.
    #[allow(dead_code)]
    pub label: String,
    pub params: GradeParams,
}

/// Bounded undo/redo over grade parameters.
///
/// Bounded on purpose: the WebGL app kept an unbounded history of full
/// snapshots, which grew without limit across a long session.
#[derive(Debug)]
pub struct History {
    entries: Vec<HistoryEntry>,
    cursor: usize,
    limit: usize,
}

// `labels`, `cursor`, `len` and `is_empty` back the history panel, which the
// tests drive directly; the UI panel that shows the stack is still to come.
#[allow(dead_code)]
impl History {
    pub fn new(initial: GradeParams, limit: usize) -> Self {
        Self {
            entries: vec![HistoryEntry {
                label: "Open".to_string(),
                params: initial,
            }],
            cursor: 0,
            limit: limit.max(2),
        }
    }

    /// Record a new state. Anything ahead of the cursor is discarded, which is
    /// what makes redo mean "redo the branch I am on".
    pub fn push(&mut self, label: impl Into<String>, params: GradeParams) {
        self.entries.truncate(self.cursor + 1);
        self.entries.push(HistoryEntry {
            label: label.into(),
            params,
        });
        if self.entries.len() > self.limit {
            let overflow = self.entries.len() - self.limit;
            self.entries.drain(0..overflow);
        }
        self.cursor = self.entries.len() - 1;
    }

    pub fn can_undo(&self) -> bool {
        self.cursor > 0
    }

    pub fn can_redo(&self) -> bool {
        self.cursor + 1 < self.entries.len()
    }

    pub fn undo(&mut self) -> Option<GradeParams> {
        if !self.can_undo() {
            return None;
        }
        self.cursor -= 1;
        Some(self.entries[self.cursor].params)
    }

    pub fn redo(&mut self) -> Option<GradeParams> {
        if !self.can_redo() {
            return None;
        }
        self.cursor += 1;
        Some(self.entries[self.cursor].params)
    }

    pub fn labels(&self) -> impl Iterator<Item = (usize, &str)> {
        self.entries
            .iter()
            .enumerate()
            .map(|(i, e)| (i, e.label.as_str()))
    }

    pub fn cursor(&self) -> usize {
        self.cursor
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

/// Everything the UI reads and writes.
pub struct AppState {
    pub params: GradeParams,
    pub view: ViewState,
    pub frame: FrameSource,
    pub lut: Option<Lut3d>,
    pub lut_name: String,
    pub history: History,
    pub match_group: MatchGroup,
    pub match_strength: f32,
    /// Set whenever the picture or the grade changed and a redraw is owed.
    ///
    /// The WebGL app re-rendered and re-measured its scopes on every animation
    /// frame whether or not anything had changed, which pinned the GPU even
    /// while paused. Here the render loop only does work when this is set.
    dirty: bool,
    /// Last error worth showing the user, rather than only logging it.
    pub last_error: Option<String>,
}

#[allow(dead_code)]
impl AppState {
    pub fn new(frame: FrameSource) -> Self {
        let params = GradeParams::default();
        Self {
            params,
            view: ViewState {
                lut_intensity: 1.0,
                ..Default::default()
            },
            frame,
            lut: None,
            lut_name: String::new(),
            history: History::new(params, 200),
            match_group: MatchGroup::new(),
            match_strength: 1.0,
            dirty: true,
            last_error: None,
        }
    }

    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    /// Mark a redraw as owed.
    pub fn touch(&mut self) {
        self.dirty = true;
    }

    /// Clear the flag once a frame has actually been drawn.
    pub fn clear_dirty(&mut self) {
        self.dirty = false;
    }

    /// Replace the grade and record it, if it actually changed.
    pub fn set_params(&mut self, label: &str, params: GradeParams) {
        if params == self.params {
            return;
        }
        self.params = params;
        self.history.push(label, params);
        self.dirty = true;
    }

    pub fn undo(&mut self) {
        if let Some(p) = self.history.undo() {
            self.params = p;
            self.dirty = true;
        }
    }

    pub fn redo(&mut self) {
        if let Some(p) = self.history.redo() {
            self.params = p;
            self.dirty = true;
        }
    }

    /// Reset to a neutral grade.
    pub fn reset_grade(&mut self) {
        self.set_params("Reset grade", GradeParams::default());
    }

    /// Load a LUT from `.cube` text.
    pub fn load_lut(&mut self, name: &str, text: &str) -> Result<(), LutError> {
        let lut = Lut3d::parse_cube(text)?;
        self.lut = Some(lut);
        self.lut_name = name.to_string();
        self.view.has_lut = true;
        self.dirty = true;
        Ok(())
    }

    pub fn clear_lut(&mut self) {
        self.lut = None;
        self.lut_name.clear();
        self.view.has_lut = false;
        self.dirty = true;
    }

    /// Replace the picture being graded.
    pub fn set_frame(&mut self, frame: FrameSource) {
        self.frame = frame;
        self.dirty = true;
    }

    /// Measure the current frame, for shot matching.
    pub fn measure_current(&self) -> Option<ImageStats> {
        ImageStats::measure(&self.frame.to_rgb(), STATS_STRIDE as usize)
    }

    /// Make the current frame the hero everything else matches to.
    pub fn set_hero_from_current(&mut self) -> bool {
        match self.measure_current() {
            Some(stats) => {
                self.match_group.set_hero(stats);
                true
            }
            None => {
                self.last_error = Some("Could not measure the current frame".to_string());
                false
            }
        }
    }

    /// Add the current frame to the match group under `id`.
    pub fn add_current_to_group(&mut self, id: &str) -> bool {
        match self.measure_current() {
            Some(stats) => {
                self.match_group.add_member(id, stats);
                true
            }
            None => {
                self.last_error = Some("Could not measure the current frame".to_string());
                false
            }
        }
    }

    /// Match the current frame to the hero and apply the result.
    ///
    /// Returns false when there is no hero yet, which is the common mistake:
    /// pressing Match before choosing what to match to.
    pub fn match_current_to_hero(&mut self) -> bool {
        let Some(hero) = self.match_group.hero().copied() else {
            self.last_error = Some("Pick a hero shot first".to_string());
            return false;
        };
        let Some(stats) = self.measure_current() else {
            self.last_error = Some("Could not measure the current frame".to_string());
            return false;
        };
        let grade = match_grade(&stats, &hero, MatchStrength::new(self.match_strength));
        self.set_params("Match to hero", grade);
        true
    }

    /// Bake the current grade to a `.cube` LUT.
    pub fn export_lut(&self, size: usize, title: &str) -> Result<String, LutError> {
        Ok(Lut3d::from_grade(&self.params, size, title)?.to_cube())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> AppState {
        AppState::new(FrameSource::grey_card(8, 8))
    }

    #[test]
    fn a_new_state_is_neutral_and_owes_a_draw() {
        let s = state();
        assert!(s.params.is_identity());
        assert!(s.is_dirty());
        assert!(s.lut.is_none());
        assert!(!s.view.has_lut);
    }

    #[test]
    fn clearing_dirty_stops_the_render_loop_repeating_work() {
        let mut s = state();
        s.clear_dirty();
        assert!(!s.is_dirty());
        s.touch();
        assert!(s.is_dirty());
    }

    #[test]
    fn setting_the_same_params_does_not_dirty_or_grow_history() {
        let mut s = state();
        s.clear_dirty();
        let before = s.history.len();
        s.set_params("no change", GradeParams::default());
        assert!(
            !s.is_dirty(),
            "an identical grade should not force a redraw"
        );
        assert_eq!(s.history.len(), before);
    }

    #[test]
    fn undo_and_redo_walk_the_grade_history() {
        let mut s = state();
        let a = GradeParams {
            exposure: 1.0,
            ..Default::default()
        };
        let b = GradeParams {
            exposure: 2.0,
            ..Default::default()
        };
        s.set_params("a", a);
        s.set_params("b", b);
        assert_eq!(s.params.exposure, 2.0);

        s.undo();
        assert_eq!(s.params.exposure, 1.0);
        s.undo();
        assert_eq!(s.params.exposure, 0.0);
        // Nothing left to undo; must hold rather than underflow.
        s.undo();
        assert_eq!(s.params.exposure, 0.0);

        s.redo();
        assert_eq!(s.params.exposure, 1.0);
        s.redo();
        assert_eq!(s.params.exposure, 2.0);
        s.redo();
        assert_eq!(s.params.exposure, 2.0);
    }

    #[test]
    fn a_new_edit_after_undo_discards_the_redo_branch() {
        let mut h = History::new(GradeParams::default(), 100);
        h.push(
            "a",
            GradeParams {
                exposure: 1.0,
                ..Default::default()
            },
        );
        h.push(
            "b",
            GradeParams {
                exposure: 2.0,
                ..Default::default()
            },
        );
        h.undo();
        assert!(h.can_redo());
        h.push(
            "c",
            GradeParams {
                exposure: 3.0,
                ..Default::default()
            },
        );
        assert!(!h.can_redo(), "the old branch should be gone");
        assert_eq!(h.entries.last().unwrap().params.exposure, 3.0);
    }

    #[test]
    fn history_is_bounded_and_drops_the_oldest_first() {
        let mut h = History::new(GradeParams::default(), 4);
        for i in 1..=10 {
            h.push(
                format!("step {i}"),
                GradeParams {
                    exposure: i as f32,
                    ..Default::default()
                },
            );
        }
        assert_eq!(h.len(), 4, "history must not grow without bound");
        // The cursor stays on the newest entry.
        assert!(h.can_undo());
        assert!(!h.can_redo());
    }

    #[test]
    fn a_history_limit_below_two_is_raised_to_something_usable() {
        let h = History::new(GradeParams::default(), 0);
        assert!(h.limit >= 2);
    }

    #[test]
    fn resetting_returns_to_neutral_and_is_undoable() {
        let mut s = state();
        s.set_params(
            "grade",
            GradeParams {
                exposure: 1.5,
                ..Default::default()
            },
        );
        s.reset_grade();
        assert!(s.params.is_identity());
        s.undo();
        assert_eq!(s.params.exposure, 1.5, "reset should be undoable");
    }

    #[test]
    fn loading_a_lut_enables_the_stage_and_clearing_it_turns_it_off() {
        let mut s = state();
        let cube = "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n";
        s.load_lut("Test Look", cube).unwrap();
        assert!(s.view.has_lut);
        assert_eq!(s.lut_name, "Test Look");

        s.clear_lut();
        assert!(!s.view.has_lut);
        assert!(s.lut.is_none());
        assert!(s.lut_name.is_empty());
    }

    #[test]
    fn a_malformed_lut_is_reported_and_leaves_the_previous_one_alone() {
        let mut s = state();
        let cube = "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n";
        s.load_lut("Good", cube).unwrap();
        assert!(s.load_lut("Bad", "not a cube file").is_err());
        assert_eq!(
            s.lut_name, "Good",
            "a failed load must not clear the good one"
        );
        assert!(s.view.has_lut);
    }

    #[test]
    fn matching_without_a_hero_refuses_and_says_why() {
        let mut s = state();
        assert!(!s.match_current_to_hero());
        assert!(s.last_error.is_some());
        assert!(s.params.is_identity(), "nothing should have been applied");
    }

    #[test]
    fn matching_to_a_brighter_hero_raises_exposure() {
        let mut s = AppState::new(FrameSource::from_rgb(4, 4, &[0.6; 48]));
        assert!(s.set_hero_from_current());

        s.set_frame(FrameSource::from_rgb(4, 4, &[0.2; 48]));
        assert!(s.match_current_to_hero());
        assert!(s.params.exposure > 0.0, "got {}", s.params.exposure);
    }

    #[test]
    fn a_group_collects_members_and_solves_one_grade_each() {
        let mut s = AppState::new(FrameSource::from_rgb(4, 4, &[0.5; 48]));
        s.set_hero_from_current();
        s.add_current_to_group("clip_a");
        s.set_frame(FrameSource::from_rgb(4, 4, &[0.2; 48]));
        s.add_current_to_group("clip_b");

        let solved = s.match_group.solve(MatchStrength::new(1.0));
        assert_eq!(solved.len(), 2);
        assert!(solved.iter().any(|(id, _)| id == "clip_b"));
    }

    #[test]
    fn exporting_a_lut_produces_parseable_cube_text() {
        let mut s = state();
        s.set_params(
            "grade",
            GradeParams {
                exposure: 0.5,
                ..Default::default()
            },
        );
        let text = s.export_lut(17, "Exported").unwrap();
        let parsed = Lut3d::parse_cube(&text).unwrap();
        assert_eq!(parsed.size(), 17);
        assert_eq!(parsed.title(), "Exported");
    }

    #[test]
    fn exporting_at_an_impossible_size_is_an_error_not_a_panic() {
        let s = state();
        assert!(s.export_lut(1, "Too small").is_err());
    }

    #[test]
    fn setting_a_frame_owes_a_redraw() {
        let mut s = state();
        s.clear_dirty();
        s.set_frame(FrameSource::grey_card(2, 2));
        assert!(s.is_dirty());
    }
}
