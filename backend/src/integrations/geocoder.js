// MOCK geocoder: offline gazetteer for seeded destinations (no API key needed).
// The frontend renders an OpenStreetMap embed from the coordinates and falls back to the address text.
const GAZETTEER = {
  goa: [15.2993, 74.124], jaipur: [26.9124, 75.7873], alleppey: [9.4981, 76.3388], manali: [32.2432, 77.1892],
  mumbai: [19.076, 72.8777], dubai: [25.2048, 55.2708], bali: [-8.4095, 115.1889], paris: [48.8566, 2.3522],
  udaipur: [24.5854, 73.7125], delhi: [28.6139, 77.209], bengaluru: [12.9716, 77.5946],
};
function geocode(city) {
  const hit = GAZETTEER[String(city || '').trim().toLowerCase()];
  return hit ? { latitude: hit[0], longitude: hit[1], provider: 'mock-gazetteer' } : null;
}
module.exports = { geocode };
