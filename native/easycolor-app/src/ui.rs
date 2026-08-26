//! The egui interface.
//!
//! Every control here follows the usability rules the WebGL app broke:
//!
//! * Double-click any slider to return it to its default. This is standard in
//!   every grading application and the web UI had it nowhere.
//! * A drag is one history entry, not one per pixel of mouse movement.
//! * Nothing is destructive without an undo behind it.
//! * Every control carries a tooltip that says what it does, not just its name.

use easycolor_core::color::{GradeParams, InputColorSpace};
use easycolor_core::shotmatch::MatchStrength;

use crate::app::AppState;

/// Something the UI asked the platform layer to do that needs file access.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UiRequest {
    OpenImage,
    OpenLut,
    ExportLut { size: usize },
}

/// A slider that resets to `default` on double-click and records one history
/// entry per drag rather than per frame.
///
/// The returned bool is true when the drag finished and the value should be
/// committed to history.
fn grade_slider(
    ui: &mut egui::Ui,
    label: &str,
    tooltip: &str,
    value: &mut f32,
    range: std::ops::RangeInclusive<f32>,
    default: f32,
) -> (bool, bool) {
    let response = ui.add(egui::Slider::new(value, range).text(label));
    let response = response.on_hover_text(format!("{tooltip}\nDouble-click to reset."));

    let mut reset = false;
    if response.double_clicked() {
        *value = default;
        reset = true;
    }
    // `drag_stopped` fires once when the handle is released, which is the
    // moment a single undo step should be recorded.
    let commit = reset || response.drag_stopped() || response.lost_focus();
    (response.changed() || reset, commit)
}

/// Draw the whole interface. Returns any request needing platform file access.
///
/// egui 0.35 is Ui-first: panels attach to a root `Ui` from `Context::run_ui`,
/// not to the context directly.
pub fn draw(ui: &mut egui::Ui, state: &mut AppState) -> Option<UiRequest> {
    let mut request = None;
    let mut changed = false;
    let mut commit = false;
    let before = state.params;

    egui::Panel::top("toolbar").show(ui, |ui| {
        ui.horizontal(|ui| {
            if ui.button("Open image…").clicked() {
                request = Some(UiRequest::OpenImage);
            }
            if ui.button("Load LUT…").clicked() {
                request = Some(UiRequest::OpenLut);
            }
            if ui.button("Export LUT…").clicked() {
                request = Some(UiRequest::ExportLut { size: 33 });
            }
            ui.separator();

            ui.add_enabled_ui(state.history.can_undo(), |ui| {
                if ui.button("Undo").on_hover_text("Ctrl+Z").clicked() {
                    state.undo();
                }
            });
            ui.add_enabled_ui(state.history.can_redo(), |ui| {
                if ui.button("Redo").on_hover_text("Ctrl+Shift+Z").clicked() {
                    state.redo();
                }
            });
            ui.separator();

            let mut bypass = state.view.bypass;
            if ui
                .toggle_value(&mut bypass, "Bypass")
                .on_hover_text("Show the ungraded source (B)")
                .changed()
            {
                state.view.bypass = bypass;
                state.touch();
            }

            let mut wipe_on = state.view.wipe.is_some();
            if ui
                .toggle_value(&mut wipe_on, "A/B wipe")
                .on_hover_text("Split the viewer: source on the left, grade on the right")
                .changed()
            {
                state.view.wipe = if wipe_on { Some(0.5) } else { None };
                state.touch();
            }
            if let Some(split) = state.view.wipe.as_mut() {
                if ui
                    .add(egui::Slider::new(split, 0.0..=1.0).text("split"))
                    .changed()
                {
                    state.touch();
                }
            }
        });
    });

    egui::Panel::right("controls")
        .default_size(320.0)
        .resizable(true)
        .show(ui, |ui| {
            egui::ScrollArea::vertical().show(ui, |ui| {
                let mut p = state.params;

                ui.heading("Primaries");
                let mut space = p.input_space;
                egui::ComboBox::from_label("Input")
                    .selected_text(match space {
                        InputColorSpace::Rec709 => "Rec.709",
                        InputColorSpace::SLog3 => "Sony S-Log3",
                        InputColorSpace::LogC3 => "ARRI Log-C3",
                    })
                    .show_ui(ui, |ui| {
                        ui.selectable_value(&mut space, InputColorSpace::Rec709, "Rec.709");
                        ui.selectable_value(&mut space, InputColorSpace::SLog3, "Sony S-Log3");
                        ui.selectable_value(&mut space, InputColorSpace::LogC3, "ARRI Log-C3");
                    });
                if space != p.input_space {
                    p.input_space = space;
                    changed = true;
                    commit = true;
                }

                for (label, tooltip, value, range, default) in [
                    (
                        "Exposure",
                        "Overall brightness, in stops. +1 doubles the light.",
                        &mut p.exposure,
                        -5.0..=5.0,
                        0.0,
                    ),
                    (
                        "Temperature",
                        "Warm (right) or cool (left).",
                        &mut p.temperature,
                        -1.0..=1.0,
                        0.0,
                    ),
                    (
                        "Tint",
                        "Green (left) or magenta (right).",
                        &mut p.tint,
                        -1.0..=1.0,
                        0.0,
                    ),
                    (
                        "Contrast",
                        "Spread around the pivot. 1.0 leaves it alone.",
                        &mut p.contrast,
                        0.0..=3.0,
                        1.0,
                    ),
                    (
                        "Pivot",
                        "The tone contrast rotates around. Mid grey is 0.435.",
                        &mut p.pivot,
                        0.05..=0.95,
                        0.435,
                    ),
                    (
                        "Saturation",
                        "Colour intensity. 0 is monochrome.",
                        &mut p.saturation,
                        0.0..=3.0,
                        1.0,
                    ),
                    (
                        "Vibrance",
                        "Saturation weighted toward already-dull colours.",
                        &mut p.vibrance,
                        -1.0..=1.0,
                        0.0,
                    ),
                ] {
                    let (c, k) = grade_slider(ui, label, tooltip, value, range, default);
                    changed |= c;
                    commit |= k;
                }

                ui.separator();
                ui.heading("Look");
                for (label, tooltip, value, range, default) in [
                    (
                        "Film density",
                        "Subtractive print-stock darkening. Enriches without crushing white.",
                        &mut p.film_density,
                        0.0..=1.0,
                        0.0,
                    ),
                    (
                        "Vignette",
                        "Darken the corners. Negative brightens them.",
                        &mut p.vignette_amount,
                        -1.0..=1.0,
                        0.0,
                    ),
                    (
                        "Vignette feather",
                        "How gradually the vignette falls off.",
                        &mut p.vignette_feather,
                        0.01..=1.0,
                        0.5,
                    ),
                ] {
                    let (c, k) = grade_slider(ui, label, tooltip, value, range, default);
                    changed |= c;
                    commit |= k;
                }

                ui.separator();
                ui.heading("LUT");
                if state.view.has_lut {
                    ui.label(format!("Loaded: {}", state.lut_name));
                    let mut intensity = state.view.lut_intensity;
                    if ui
                        .add(egui::Slider::new(&mut intensity, 0.0..=1.0).text("Mix"))
                        .on_hover_text("Blend the look against the ungraded picture")
                        .changed()
                    {
                        state.view.lut_intensity = intensity;
                        state.touch();
                    }
                    if ui.button("Remove LUT").clicked() {
                        state.clear_lut();
                    }
                } else {
                    ui.label("No LUT loaded.");
                }

                ui.separator();
                ui.heading("Batch & Match");
                ui.label("Pick a hero shot, then match every other clip to it.");
                if ui
                    .button("Set current frame as hero")
                    .on_hover_text("The look everything else will be matched to")
                    .clicked()
                {
                    state.set_hero_from_current();
                }
                ui.add(egui::Slider::new(&mut state.match_strength, 0.0..=1.0).text("Strength"))
                    .on_hover_text(
                        "1.0 lands on the hero; lower keeps some of this shot's character",
                    );

                let has_hero = state.match_group.hero().is_some();
                ui.add_enabled_ui(has_hero, |ui| {
                    if ui.button("Match current frame to hero").clicked() {
                        state.match_current_to_hero();
                    }
                });
                if !has_hero {
                    ui.small("Set a hero shot to enable matching.");
                } else {
                    ui.small(format!("{} clip(s) in the group.", state.match_group.len()));
                }

                ui.separator();
                if ui.button("Reset grade").clicked() {
                    state.reset_grade();
                }

                if changed {
                    state.params = p;
                    state.touch();
                }
            });
        });

    if let Some(err) = state.last_error.clone() {
        egui::Panel::bottom("status").show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.colored_label(egui::Color32::from_rgb(230, 120, 100), &err);
                if ui.button("Dismiss").clicked() {
                    state.last_error = None;
                }
            });
        });
    }

    // Commit one history entry per completed interaction, not per frame.
    if commit && state.params != before {
        let params = state.params;
        state.params = before;
        state.set_params("Adjust grade", params);
    }

    request
}

/// Keyboard shortcuts, in one place.
///
/// The WebGL app registered three separate global `keydown` listeners with
/// three copies of a guard that let Ctrl+C, Ctrl+S and Ctrl+W through to the
/// grading tools. Here there is one table and modifiers are explicit.
pub fn handle_shortcuts(ctx: &egui::Context, state: &mut AppState) {
    ctx.input_mut(|i| {
        // Undo / redo.
        if i.consume_key(egui::Modifiers::COMMAND, egui::Key::Z) {
            state.undo();
        }
        if i.consume_key(
            egui::Modifiers::COMMAND | egui::Modifiers::SHIFT,
            egui::Key::Z,
        ) || i.consume_key(egui::Modifiers::COMMAND, egui::Key::Y)
        {
            state.redo();
        }
        // Bypass. Deliberately requires no modifier, and is not consumed when
        // one is held, so Ctrl+B stays free for the host.
        if i.consume_key(egui::Modifiers::NONE, egui::Key::B) {
            state.view.bypass = !state.view.bypass;
            state.touch();
        }
    });
}

/// Match a group of clips to its hero in one pass.
///
/// Drives the batch side of Batch & Match; the UI exposes single-clip matching
/// today and the batch button lands with media import.
#[allow(dead_code)]
pub fn solve_group(state: &AppState) -> Vec<(String, GradeParams)> {
    state
        .match_group
        .solve(MatchStrength::new(state.match_strength))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::FrameSource;

    fn state() -> AppState {
        AppState::new(FrameSource::grey_card(4, 4))
    }

    #[test]
    fn solving_an_empty_group_yields_nothing() {
        assert!(solve_group(&state()).is_empty());
    }

    #[test]
    fn solving_a_group_returns_one_grade_per_member() {
        let mut s = AppState::new(FrameSource::from_rgb(4, 4, &[0.5; 48]));
        s.set_hero_from_current();
        s.add_current_to_group("a");
        s.set_frame(FrameSource::from_rgb(4, 4, &[0.2; 48]));
        s.add_current_to_group("b");
        assert_eq!(solve_group(&s).len(), 2);
    }

    #[test]
    fn match_strength_reaches_the_solver() {
        let mut s = AppState::new(FrameSource::from_rgb(4, 4, &[0.6; 48]));
        s.set_hero_from_current();
        s.set_frame(FrameSource::from_rgb(4, 4, &[0.2; 48]));
        s.add_current_to_group("a");

        s.match_strength = 1.0;
        let full = solve_group(&s)[0].1.exposure;
        s.match_strength = 0.5;
        let half = solve_group(&s)[0].1.exposure;
        assert!(half < full && half > 0.0, "half {half} vs full {full}");
    }

    #[test]
    fn ui_requests_compare_by_value() {
        assert_eq!(UiRequest::OpenImage, UiRequest::OpenImage);
        assert_ne!(UiRequest::OpenImage, UiRequest::OpenLut);
        assert_eq!(
            UiRequest::ExportLut { size: 33 },
            UiRequest::ExportLut { size: 33 }
        );
    }
}
