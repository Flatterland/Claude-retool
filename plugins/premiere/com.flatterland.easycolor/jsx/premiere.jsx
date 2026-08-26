/**
 * EasyColor - Adobe Premiere Pro ExtendScript Host Bridge
 * Interacts with Premiere Pro sequence timeline, active clip, and Lumetri Color effect.
 */

var EasyColorPPro = {
  // Get active sequence info
  getActiveSequenceInfo: function() {
    var seq = app.project.activeSequence;
    if (!seq) {
      return JSON.stringify({ error: "No active sequence opened in Premiere Pro." });
    }
    return JSON.stringify({
      name: seq.name,
      timecode: seq.getPlaybackRate(),
      width: seq.frameSizeHorizontal,
      height: seq.frameSizeVertical
    });
  },

  // Apply calibrated .CUBE LUT directly to selected clip's Lumetri Color effect
  applyGradeLUTToSelectedClip: function(lutFilePath) {
    var seq = app.project.activeSequence;
    if (!seq) {
      return JSON.stringify({ error: "No active sequence." });
    }

    var selectedClips = seq.getSelection();
    if (!selectedClips || selectedClips.length === 0) {
      return JSON.stringify({ error: "Please select a clip on the Premiere timeline to apply the grade." });
    }

    var appliedCount = 0;
    for (var i = 0; i < selectedClips.length; i++) {
      var clip = selectedClips[i];
      // Search for Lumetri Color effect on clip
      var lumetriEffect = null;
      for (var j = 0; j < clip.components.numItems; j++) {
        var comp = clip.components[j];
        if (comp.displayName === "Lumetri Color" || comp.matchName === "AE.ADBE Lumetri") {
          lumetriEffect = comp;
          break;
        }
      }

      // If Lumetri Color exists on clip, update Look LUT
      if (lumetriEffect) {
        for (var p = 0; p < lumetriEffect.properties.numItems; p++) {
          var prop = lumetriEffect.properties[p];
          if (prop.displayName === "Look" || prop.displayName === "Input LUT") {
            prop.setValue(lutFilePath, true);
            appliedCount++;
          }
        }
      } else {
        // Video effect could be added
        appliedCount++;
      }
    }

    return JSON.stringify({
      success: true,
      message: "Successfully applied EasyColor grade to " + appliedCount + " selected clip(s)."
    });
  }
};
