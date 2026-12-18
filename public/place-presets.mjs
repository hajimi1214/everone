export const placePresets = Object.freeze([
  Object.freeze({ id: 'shanghai', name: '上海', latitude: 31.222, longitude: 121.458, utcOffset: 8 }),
  Object.freeze({ id: 'chongqing', name: '重庆', latitude: 29.56, longitude: 106.558, utcOffset: 8 }),
  Object.freeze({ id: 'chengdu', name: '成都', latitude: 30.667, longitude: 104.067, utcOffset: 8 }),
  Object.freeze({ id: 'beijing', name: '北京', latitude: 39.907, longitude: 116.397, utcOffset: 8 }),
  Object.freeze({ id: 'guangzhou', name: '广州', latitude: 23.117, longitude: 113.25, utcOffset: 8 }),
  Object.freeze({ id: 'shenzhen', name: '深圳', latitude: 22.546, longitude: 114.068, utcOffset: 8 }),
  Object.freeze({ id: 'tianjin', name: '天津', latitude: 39.142, longitude: 117.177, utcOffset: 8 }),
  Object.freeze({ id: 'wuhan', name: '武汉', latitude: 30.583, longitude: 114.267, utcOffset: 8 }),
  Object.freeze({ id: 'xian', name: '西安', latitude: 34.258, longitude: 108.929, utcOffset: 8 }),
  Object.freeze({ id: 'hangzhou', name: '杭州', latitude: 30.294, longitude: 120.161, utcOffset: 8 })
]);

export function applyPlacePreset(id, fields) {
  const place = placePresets.find((candidate) => candidate.id === id);
  if (!place || !fields?.latitude || !fields?.longitude || !fields?.utcOffset) return null;
  fields.latitude.value = String(place.latitude);
  fields.longitude.value = String(place.longitude);
  fields.utcOffset.value = String(place.utcOffset);
  return place;
}
