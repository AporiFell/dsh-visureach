export const overview = 'The catalogue retains all independent nomination reasons on each original address. D1 compares local residuals to a registered temporal median. D2 measures registered pair differences. D3 measures projected region-to-edge geometry. D4 records supported image shifts. D5 preserves visibility gaps or changes without usable registration. D6 marks coverage. Ask observer_guide with dimension D1–D6 for measurement details and limits. You can query any combination or read any legal original directly.'

export const dimensions = {
  D1: {
    channels: ['localized_visible_residual'],
    judgment: 'A local component survived thresholding on the maximum channel residual against the median of nearby translation-aligned YCrCb images. The median represents a dominant comparison state. At 5 FPS the fit attempts four samples on each side inside the analysis window, requires at least three registrations, and uses their common overlap.',
    queryable: 'Actual registered reference frame IDs, region in analysis pixels, component area, center, compactness, local strength, nearby overlapping proposals and comparison root.',
    limits: 'Quality, registration, the 0.115 pixel residual threshold, component size and shape, a 3px image margin, a 2.5% component upper fraction and three strongest regions can affect coverage. Persistent states may be absorbed by the median; a transient between sampled frames has no measurements.',
    boundary: 'Supports a local residual in the measured overlap. Motion, a full object, object identity and the physical cause remain open.',
  },
  D2: {
    channels: ['local_state_comparison_earlier', 'local_state_comparison_later'],
    judgment: 'Within an analysis window, the two adjacent sampled images pass quality, translation and overlap checks. The algorithm measures absolute grayscale residual in both directions, excluding invalid overlap, and may nominate the strongest accepted component separately at each endpoint.',
    queryable: 'Comparison endpoints, shared phase root, destination region and within-dimension priority. Full pair pixels and standalone geometry are recomputed by visual_compare when requested.',
    limits: 'Adjacent span shrinks when sampling density rises. Gradual transitions, registered-away geometry, large or diffuse residuals and unsupported alignments can be missed.',
    boundary: 'An accepted footprint supports image contrast between actual endpoints. Intermediate times and the cause of the difference remain unmeasured by this nomination.',
  },
  D3: {
    channels: ['component_near_repeatable_edge'],
    judgment: 'An accepted temporal-median residual component has an external edge in the Canny map of the registered median within 28 analysis pixels of its center. Distance affects priority within this dimension.',
    queryable: 'Region, edge coordinate and distance in analysis pixels, actual registered reference IDs and root. D1 often reuses this root. If an explicitly signed study catalogue contains paired projected points or edges, exact detail exposes their actual stored support.',
    limits: 'Requires a detected component and a nearby external edge. Stable components without a measured residual, moving or weak references and changing visibility can be missed.',
    boundary: 'Supports a 2D proximity measurement in its comparison frame. Contact, depth, physical distance, continuous motion and identity need other evidence.',
  },
  D4: {
    channels: ['registered_view_shift'],
    judgment: 'A phase-correlation translation between adjacent accepted samples meets moving-support criteria based on shift, response, overlap and residual reduction along the installed indexer route.',
    queryable: 'Earlier and later original addresses, measured x/y shift in analysis pixels, shared comparison root. Use visual_compare for fresh pair diagnostics.',
    limits: 'Translation is limited for rotation, parallax, low texture, small changes at high sampling rates and motion of a large foreground region.',
    boundary: 'Supports a pairwise image shift. Camera path, scene boundary and physical crossing remain open.',
  },
  D5: {
    channels: ['visible_before_candidate_gap', 'sampled_detection_gap', 'visible_after_candidate_gap', 'wide_change_unregistered'],
    judgment: 'The gap route records two differing accepted residual components and an intermediate sampled gap with sufficient registrations within 1.3 seconds. The wide-change route records adjacent normalized raw grayscale MAD of at least 0.065 where registration is unusable.',
    queryable: 'Gap or adjacent comparison addresses, related roots, gap samples, alternative explanations and any supported endpoint region.',
    limits: 'The gap route needs visible nominated endpoints and an evaluable interior sampled frame. Similar endpoints, texture-poor samples, local subtle changes or a gap outside the coarse pool can evade these routes.',
    boundary: 'These are leads for unresolved comparisons. Failure to match provides no proof of disappearance, change of identity, edit, or uninterrupted continuity.',
  },
  D6: {
    channels: ['endpoint', 'coverage_anchor'],
    judgment: 'Choose rounded positions evenly over sample rank within each analysis window, including both window endpoints, up to eight different addresses in the window.',
    queryable: 'Exact source PTS, time base, original frame identifier and coverage root; the source address is its own reference.',
    limits: 'No visual measure guides the anchors. Sample rank and seconds diverge with irregular timing; unobserved changes can occur between anchors.',
    boundary: 'Marks temporal coverage only. The content, stability, and evidence value of a frame or unobserved time require checking.',
  },
}

export function dimensionGuide(dimension) {
  const data = dimensions[dimension]
  if (!data) return {status:'unknown_dimension', available:Object.keys(dimensions)}
  return {dimension, ...data, examples: {
    search: {dimension, mode:'earliest', page_size:4},
    details: {dimension, nomination_pts:'<integer PTS from catalog_search>'},
    replay: {result_ref:'<result_ref from evidence_search>', path:['nomination_details','0']},
  }, distinction:'Examples are optional. Catalogue roots identify reused calculations; multiple reasons on one root retain their distinct meaning.'}
}
