// Every map the game offers. scripts/build-map.mjs reads this.
//
// Sizes are in tiles. Countries sit at their historical capitals; colours are soft atlas tones
// kept away from blue, which is the player's own colour.
//
// Shared settings:
//   minIsland      land pieces smaller than this many tiles become sea
//   maxCrossing    longest automatic sea crossing, in tiles
//   shortCrossing  straits this short always get a crossing, even if the land is already joined
//   extraCrossings hand-placed sea routes [name, lat, lon, lat, lon]; ends snap to the nearest coast
//   townSpacing    minimum tiles between two town names of the same era
//   maxTribeTier   1 = only the tribes meant for the world map, 2 = every tribe in the area

const C = {
  rome: '#b4473d', macedon: '#c9a237', england: '#4f9a82', china: '#cf7a3c', mongols: '#8d6aa8',
  egypt: '#8fa25a', persia: '#a8577f', india: '#d99a52', japan: '#c25b6a', mali: '#b98543',
  maya: '#4e9a6f', inca: '#bf6a4c', carthage: '#8a66b0', babylon: '#5c9a95', saba: '#c48a5c',
  khmer: '#c9a237', daiviet: '#b4473d', srivijaya: '#4f9a82', pagan: '#a8577f',
};

export const MAPS = [
  {
    id: 'europe', name: 'Europe (test map)', blurb: 'The small test map: ancient Europe and its edges.',
    projection: 'equirect', lon0: -12, lon1: 42, lat0: 33, lat1: 62, width: 480,
    minIsland: 12, maxCrossing: 11, shortCrossing: 3,
    extraCrossings: [
      ['Britain to Brittany', 50.35, -4.15, 48.7, -3.95],
      ['Britain to the Low Countries', 52.45, 1.75, 52.35, 4.6],
    ],
    countries: [
      { name: 'Rome', color: C.rome, lat: 41.9, lon: 12.5 },
      { name: 'Macedon', color: C.macedon, lat: 40.76, lon: 22.52 },
      { name: 'Britannia', color: C.england, lat: 52.3, lon: -1.2 },
    ],
    townSpacing: 9, maxTownRank: 3, landSpacing: 30, maxLandRank: 2,
    maxTribeTier: 2, tribeGap: 9, tribeGapCountry: 14,
  },
  {
    id: 'world', name: 'The World', blurb: 'Every continent but Antarctica. Twelve empires, from Rome to the Inca.',
    projection: 'equalearth', center: 11, latTop: 76, latBottom: -56.5, width: 1200,
    dropBelowLat: -60, iceIsCutOff: true,
    minIsland: 6, maxCrossing: 8, shortCrossing: 2, coastTolerance: 0.35,
    extraCrossings: [
      ['Bering Strait', 66.05, -169.7, 65.6, -168.1],
      ['Scotland to Iceland (Norse route)', 58.6, -3.1, 64.3, -15.2],
      ['Iceland to Greenland (Norse route)', 65.7, -22.5, 65.6, -37.7],
      ['Davis Strait (Norse route)', 66.9, -53.7, 66.6, -61.6],
      ['Mozambique Channel', -15.0, 40.7, -15.7, 46.3],
      ['Tasman Sea (Polynesian route)', -33.9, 151.3, -35.3, 174.3],
      ['Timor Sea', -10.3, 123.8, -14.2, 126.6],
      ['Britain to the Low Countries', 52.45, 1.75, 52.35, 4.6],
      ['Borneo to the Philippines (Sulu Sea)', 6.0, 118.3, 6.9, 122.07],
      ['Bashi Channel', 18.5, 121.0, 22.0, 120.8],
    ],
    countries: [
      { name: 'Rome', color: C.rome, lat: 41.9, lon: 12.5 },
      { name: 'Macedon', color: C.macedon, lat: 40.76, lon: 22.52 },
      { name: 'England', color: C.england, lat: 52.3, lon: -1.2 },
      { name: 'China', color: C.china, lat: 34.6, lon: 112.4 },
      { name: 'Mongols', color: C.mongols, lat: 47.2, lon: 102.8 },
      { name: 'Egypt', color: C.egypt, lat: 29.9, lon: 31.2 },
      { name: 'Persia', color: C.persia, lat: 29.9, lon: 52.9 },
      { name: 'India', color: C.india, lat: 25.6, lon: 85.1 },
      { name: 'Japan', color: C.japan, lat: 34.7, lon: 135.8 },
      { name: 'Mali', color: C.mali, lat: 13.0, lon: -6.5 },
      { name: 'Maya', color: C.maya, lat: 17.2, lon: -89.6 },
      { name: 'Inca', color: C.inca, lat: -13.5, lon: -72.0 },
    ],
    townSpacing: 11, maxTownRank: 2, landSpacing: 40, maxLandRank: 1, seaSet: 'w', maxSeaSize: 14,
    maxTribeTier: 1, tribeGap: 11, tribeGapCountry: 16,
  },
  {
    id: 'mediterranean', name: 'Mediterranean', blurb: 'Rome, Macedon, Carthage and Egypt around the Middle Sea.',
    projection: 'equirect', lon0: -10, lon1: 37.5, lat0: 27, lat1: 47.5, width: 540,
    minIsland: 10, maxCrossing: 10, shortCrossing: 3,
    extraCrossings: [
      ['Sicily to Africa', 37.8, 12.45, 37.0, 11.0],
      ['Crete to Greece', 35.5, 23.6, 36.45, 22.9],
      ['Crete to Rhodes and Asia', 35.2, 26.3, 36.1, 27.8],
      ['Cyprus to the Levant', 35.4, 34.0, 35.5, 35.9],
      ['Sardinia to Italy', 40.9, 9.7, 42.4, 11.2],
      ['Mallorca to Hispania', 39.6, 2.4, 41.0, 0.9],
      ['Mallorca to Sardinia', 39.9, 3.3, 39.9, 8.4],
    ],
    countries: [
      { name: 'Rome', color: C.rome, lat: 41.9, lon: 12.5 },
      { name: 'Macedon', color: C.macedon, lat: 40.76, lon: 22.52 },
      { name: 'Carthage', color: C.carthage, lat: 36.85, lon: 10.2 },
      { name: 'Egypt', color: C.egypt, lat: 30.6, lon: 31.0 },
    ],
    townSpacing: 10, maxTownRank: 3, landSpacing: 32, maxLandRank: 2,
    maxTribeTier: 2, tribeGap: 9, tribeGapCountry: 14,
  },
  {
    id: 'mideast', name: 'Middle East', blurb: 'From Greece to the Indus: Macedon, Persia, Egypt, Babylon and Saba.',
    projection: 'equirect', lon0: 19, lon1: 64, lat0: 11, lat1: 44, width: 420,
    minIsland: 10, maxCrossing: 10, shortCrossing: 3,
    extraCrossings: [
      ['Crete to Greece', 35.5, 23.6, 36.45, 22.9],
      ['Cyprus to the Levant', 35.4, 34.0, 35.5, 35.9],
    ],
    countries: [
      { name: 'Macedon', color: C.macedon, lat: 40.76, lon: 22.52 },
      { name: 'Persia', color: C.persia, lat: 29.9, lon: 52.9 },
      { name: 'Egypt', color: C.egypt, lat: 29.9, lon: 31.2 },
      { name: 'Babylon', color: C.babylon, lat: 32.5, lon: 44.4 },
      { name: 'Saba', color: C.saba, lat: 15.4, lon: 45.3 },
    ],
    townSpacing: 10, maxTownRank: 3, landSpacing: 32, maxLandRank: 2,
    maxTribeTier: 2, tribeGap: 9, tribeGapCountry: 14,
  },
  {
    id: 'seasia', name: 'Southeast Asia', blurb: 'Jungles, rivers and islands: China, Khmer, Dai Viet, Srivijaya and Pagan.',
    projection: 'equirect', lon0: 88, lon1: 132, lat0: -11, lat1: 29, width: 560,
    minIsland: 10, maxCrossing: 22, shortCrossing: 3,
    extraCrossings: [
      ['Strait of Malacca', 2.2, 101.9, 1.6, 101.3],
      ['Borneo to Malaya', 1.5, 109.7, 1.6, 104.2],
      ['Java to Borneo', -6.9, 110.4, -3.4, 114.5],
      ['Luzon to Taiwan', 18.5, 121.0, 22.0, 120.8],
      ['Borneo to the Philippines (Sulu Sea)', 6.0, 118.3, 6.9, 122.07],
    ],
    countries: [
      { name: 'China', color: C.china, lat: 23.1, lon: 113.3 },
      { name: 'Khmer', color: C.khmer, lat: 13.4, lon: 103.9 },
      { name: 'Dai Viet', color: C.daiviet, lat: 21.0, lon: 105.8 },
      { name: 'Srivijaya', color: C.srivijaya, lat: -3.0, lon: 104.7 },
      { name: 'Pagan', color: C.pagan, lat: 21.2, lon: 94.9 },
    ],
    townSpacing: 10, maxTownRank: 3, landSpacing: 32, maxLandRank: 2,
    maxTribeTier: 2, tribeGap: 9, tribeGapCountry: 14,
  },
];
