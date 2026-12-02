/**
 * WGS-84 (手机 GPS 原始坐标, 安卓 LocationManager 给的) 与 GCJ-02 (国内地图与线网数据用的) 互换。
 * 深圳一带两者差三五百米, 和车站围栏半径同一量级, 不换就判错站。公开的标准换算, 反算用一次迭代修正 (误差 < 1 米)。
 */
const A = 6378245.0;
const EE = 0.006693421622965943;

function delta(lat: number, lon: number): [number, number] {
  const x = lon - 105;
  const y = lat - 35;
  let dLat = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  dLat += ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) / 3;
  dLat += ((20 * Math.sin(y * Math.PI) + 40 * Math.sin((y / 3) * Math.PI)) * 2) / 3;
  dLat += ((160 * Math.sin((y / 12) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30)) * 2) / 3;
  let dLon = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  dLon += ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) / 3;
  dLon += ((20 * Math.sin(x * Math.PI) + 40 * Math.sin((x / 3) * Math.PI)) * 2) / 3;
  dLon += ((150 * Math.sin((x / 12) * Math.PI) + 300 * Math.sin((x / 30) * Math.PI)) * 2) / 3;
  const rad = (lat / 180) * Math.PI;
  const m = 1 - EE * Math.sin(rad) * Math.sin(rad);
  const s = Math.sqrt(m);
  return [(dLat * 180) / (((A * (1 - EE)) / (m * s)) * Math.PI), (dLon * 180) / ((A / s) * Math.cos(rad) * Math.PI)];
}

export function wgsToGcj(lat: number, lon: number): [number, number] {
  const [dLat, dLon] = delta(lat, lon);
  return [lat + dLat, lon + dLon];
}

export function gcjToWgs(lat: number, lon: number): [number, number] {
  const [gLat, gLon] = wgsToGcj(lat, lon);
  const [wLat, wLon] = [lat - (gLat - lat), lon - (gLon - lon)];
  const [cLat, cLon] = wgsToGcj(wLat, wLon);
  return [wLat + (lat - cLat), wLon + (lon - cLon)];
}
