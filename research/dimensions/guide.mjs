import { DIMENSIONS, lookupDimension } from '../../video_observer_offline060/capability_catalog.js'

export const overview = 'The catalogue retains all independent nomination reasons on each original address. D1 compares local residuals to a registered temporal median. D2 measures registered pair differences. D3 measures projected region-to-edge geometry. D4 records supported image shifts. D5 preserves visibility gaps or changes without usable registration. D6 marks coverage. Ask observer_guide with dimension D1–D6 for measurement details and limits. You can query any combination or read any legal original directly.'

export const dimensions = DIMENSIONS

export function dimensionGuide(dimension) {
  return lookupDimension(dimension, new Map(), {})
}
