/** Who is on the Europe test map. Countries sit at their real homes; tribes at their historical lands. */
export interface CountrySetup {
  name: string;
  color: string;
  lat: number;
  lon: number;
}

export const HUMAN_COLOR = '#1f5fbf';

// Three countries whose famous generals (Alexander, Caesar, Richard) are already chosen.
// Milestone 1 runs them on a basic AI with no general yet.
export const COUNTRIES: CountrySetup[] = [
  { name: 'Rome', color: '#c23b22', lat: 41.9, lon: 12.5 },
  { name: 'Macedon', color: '#e08a00', lat: 40.76, lon: 22.52 },
  { name: 'Britannia', color: '#138a72', lat: 52.3, lon: -1.2 },
];

export const TRIBE_COLORS = [
  '#8d7b68', '#7f8a6a', '#9a8a70', '#857565', '#6f7d7a', '#8a7f5a', '#7a6f80', '#96806a', '#7d6d5d', '#8b8f78',
];

/** [name, lat, lon]. Approximate homes. */
export const TRIBES: [string, number, number][] = [
  ['Picts', 57.0, -3.8], ['Brigantes', 54.2, -2.0], ['Silures', 51.7, -3.4], ['Ulaid', 54.5, -6.5],
  ['Laigin', 52.8, -7.0], ['Armoricani', 48.2, -2.8], ['Arverni', 45.8, 3.1], ['Aquitani', 43.8, -0.5],
  ['Belgae', 50.3, 3.5], ['Helvetii', 46.8, 7.5], ['Lusitani', 39.5, -7.8], ['Celtiberi', 41.3, -2.5],
  ['Turdetani', 37.4, -5.5], ['Cantabri', 43.1, -4.5], ['Ligures', 44.3, 8.5], ['Samnites', 41.5, 14.8],
  ['Sicels', 37.5, 14.3], ['Corsi', 42.1, 9.1], ['Suebi', 51.5, 11.5], ['Cherusci', 52.3, 9.0],
  ['Frisii', 53.1, 6.0], ['Cimbri', 56.5, 9.3], ['Boii', 50.0, 14.5], ['Marcomanni', 48.6, 17.5],
  ['Goths', 53.8, 18.7], ['Venedi', 52.3, 21.5], ['Aestii', 54.8, 22.0], ['Suiones', 59.3, 16.5],
  ['Geats', 58.0, 13.5], ['Getae', 44.0, 26.5], ['Dacians', 46.3, 24.0], ['Thracians', 42.3, 25.5],
  ['Illyrians', 43.0, 18.5], ['Pannonians', 46.5, 17.0], ['Scythians', 46.8, 34.0], ['Sarmatians', 49.5, 38.0],
  ['Budini', 52.0, 33.0], ['Neuri', 51.0, 27.5], ['Galatians', 39.5, 33.0], ['Phrygians', 38.8, 30.5],
  ['Lydians', 38.5, 28.0], ['Cilicians', 37.0, 34.8], ['Colchians', 42.0, 41.5], ['Numidians', 36.0, 6.0],
  ['Mauri', 34.6, -4.5], ['Gaetuli', 34.2, 1.5], ['Taurians', 44.8, 34.3], ['Epirotes', 39.6, 20.8],
];
