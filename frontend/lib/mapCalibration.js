// Corrections for radar PNGs with padding / scale mismatch.
// Backend returns AWPy MAP_DATA; this file only fixes the chosen PNG crop/offset.
export const MAP_IMAGE_CALIBRATION = {
  de_mirage: { imageCrop: { x: 107, y: 93, w: 909, h: 848 }, offset: { x: 0, y: 0 }, zoom: 1 },
  de_inferno: { imageCrop: { x: 69, y: 64, w: 906, h: 887 }, offset: { x: -3, y: -45 }, zoom: 1.138 },
  de_overpass: { imageCrop: { x: 161, y: 18, w: 816, h: 1006 }, offset: { x: -25, y: 25 }, zoom: 1 },
  de_ancient: { imageCrop: { x: 125, y: 75, w: 750, h: 864 }, offset: { x: 15, y: -5 }, zoom: 1.119 },
  de_dust2: { imageCrop: { x: 52, y: 13, w: 924, h: 994 }, offset: { x: 15, y: 0 }, zoom: 1 },
};

export function cloneCalibration(calibration) {
  if (!calibration) return null;
  return JSON.parse(JSON.stringify(calibration));
}

export function getMapCalibration(mapName) {
  return cloneCalibration(MAP_IMAGE_CALIBRATION[mapName] || null);
}
