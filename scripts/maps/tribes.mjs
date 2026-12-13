// Tribes: weak AI peoples that start small and are easy to absorb. [name, lat, lon, tier]
//   tier 1: also on the world map (spread out); tier 2: regional maps only.
// Naming rule (Cindy, 13 Dec 2026): outside Europe, peoples that are gone keep their real names
// (Scythians, Huns, Olmecs); living native peoples get names from their land ("Plains Clans").
// Each map takes the tribes inside its edges, in this order, skipping any too close to a country
// or to a tribe already placed.

export const TRIBES = [
  // ---- Europe (the prototype's list, historical homes)
  ['Picts', 57.0, -3.8, 1], ['Brigantes', 54.2, -2.0, 2], ['Silures', 51.7, -3.4, 2], ['Ulaid', 54.5, -6.5, 2],
  ['Laigin', 52.8, -7.0, 1], ['Armoricani', 48.2, -2.8, 2], ['Arverni', 45.8, 3.1, 1], ['Aquitani', 43.8, -0.5, 2],
  ['Belgae', 50.3, 3.5, 1], ['Helvetii', 46.8, 7.5, 2], ['Lusitani', 39.5, -7.8, 1], ['Celtiberi', 41.3, -2.5, 1],
  ['Turdetani', 37.4, -5.5, 2], ['Cantabri', 43.1, -4.5, 2], ['Ligures', 44.3, 8.5, 2], ['Samnites', 41.5, 14.8, 2],
  ['Sicels', 37.5, 14.3, 2], ['Corsi', 42.1, 9.1, 2], ['Suebi', 51.5, 11.5, 1], ['Cherusci', 52.3, 9.0, 2],
  ['Frisii', 53.1, 6.0, 2], ['Cimbri', 56.5, 9.3, 1], ['Boii', 50.0, 14.5, 2], ['Marcomanni', 48.6, 17.5, 2],
  ['Goths', 53.8, 18.7, 1], ['Venedi', 52.3, 21.5, 2], ['Aestii', 54.8, 22.0, 2], ['Suiones', 59.3, 16.5, 1],
  ['Geats', 58.0, 13.5, 2], ['Getae', 44.0, 26.5, 2], ['Dacians', 46.3, 24.0, 1], ['Thracians', 42.3, 25.5, 2],
  ['Illyrians', 43.0, 18.5, 2], ['Pannonians', 46.5, 17.0, 2], ['Scythians', 46.8, 34.0, 1], ['Sarmatians', 49.5, 38.0, 1],
  ['Budini', 52.0, 33.0, 1], ['Neuri', 51.0, 27.5, 2], ['Galatians', 39.5, 33.0, 1], ['Phrygians', 38.8, 30.5, 2],
  ['Lydians', 38.5, 28.0, 2], ['Cilicians', 37.0, 34.8, 2], ['Colchians', 42.0, 41.5, 1], ['Numidians', 36.0, 6.0, 1],
  ['Mauri', 34.6, -4.5, 1], ['Gaetuli', 34.2, 1.5, 2], ['Taurians', 44.8, 34.3, 2], ['Epirotes', 39.6, 20.8, 2],
  ['Fenni', 61.5, 25.5, 1], ['Rugii', 54.4, 13.4, 2], ['Vandals', 51.0, 16.5, 2],

  // ---- North Africa, Egypt's edges, Nubia, Ethiopia
  ['Garamantes', 26.5, 13.0, 1], ['Nasamones', 30.5, 19.0, 2], ['Marmaridae', 31.3, 24.5, 2], ['Libu', 29.5, 26.5, 2],
  ['Kushites', 18.5, 31.8, 1], ['Blemmyes', 22.5, 34.5, 2], ['Nobatae', 21.5, 31.0, 2], ['Axumites', 14.1, 38.7, 1],
  ['Punt', 10.5, 45.0, 1],
  // ---- Arabia, Levant, Mesopotamia, Persia, Caucasus
  ['Nabataeans', 30.3, 35.6, 1], ['Lihyanites', 26.6, 37.9, 2], ['Thamud', 28.0, 36.8, 2], ['Kinda', 23.5, 45.5, 1],
  ['Gerrhaeans', 25.5, 49.4, 1], ['Magan', 23.0, 57.5, 1], ['Hadramites', 15.9, 48.8, 1], ['Qatabanians', 14.6, 45.8, 2],
  ['Lakhmids', 31.8, 44.6, 2], ['Ghassanids', 32.5, 36.5, 2], ['Arameans', 35.5, 39.5, 2], ['Assyrians', 36.4, 43.2, 2],
  ['Elamites', 31.5, 48.5, 2], ['Medes', 35.0, 48.5, 1], ['Urartians', 39.3, 43.5, 1], ['Albani', 41.0, 47.5, 2],
  ['Hyrcanians', 36.8, 54.5, 2], ['Carmanians', 29.5, 57.0, 2], ['Parthians', 37.2, 57.8, 1], ['Gedrosians', 26.5, 63.0, 1],
  ['Arachosians', 31.5, 65.7, 2], ['Dahae', 39.0, 56.0, 2], ['Bactrians', 36.7, 67.0, 2], ['Sogdians', 39.8, 66.0, 1],
  ['Massagetae', 43.5, 61.0, 1], ['Saka', 43.0, 77.0, 1], ['Huns', 47.5, 57.0, 1], ['Alans', 44.0, 44.5, 2],
  ['Khazars', 47.0, 46.0, 2], ['Volga Bulgars', 55.0, 49.0, 1], ['Wusun', 43.5, 79.5, 2],
  // ---- India, Sri Lanka
  ['Gandharans', 34.0, 72.0, 1], ['Kambojas', 35.0, 69.0, 2], ['Kushans', 31.0, 71.0, 2], ['Western Satraps', 23.0, 70.0, 1],
  ['Malavas', 23.5, 76.0, 2], ['Satavahanas', 18.5, 76.0, 1], ['Vakatakas', 20.5, 79.0, 2], ['Kalinga', 20.3, 85.8, 1],
  ['Cholas', 10.8, 79.1, 1], ['Pandyas', 9.6, 77.8, 2], ['Cheras', 10.5, 76.2, 2], ['Rajarata', 8.3, 80.4, 1],
  ['Vanga', 23.5, 90.0, 1], ['Kamarupa', 26.1, 91.7, 1],
  // ---- Central Asia, Tibet, Mongolia, Siberia
  ['Tocharians', 41.7, 83.0, 1], ['Yuezhi', 39.5, 98.5, 1], ['Zhangzhung', 31.0, 81.0, 1], ['Sumpa', 33.0, 93.0, 2],
  ['Kokonor Clans', 36.5, 99.5, 1], ['Xiongnu', 41.5, 111.0, 1], ['Xianbei', 45.0, 120.0, 1], ['Donghu', 43.0, 118.0, 2],
  ['Dingling', 52.0, 100.0, 2], ['Yenisei Clans', 53.0, 92.0, 1], ['Baikal Clans', 53.0, 107.0, 1], ['Ural Clans', 58.0, 58.0, 1],
  ['Taiga Clans', 60.0, 75.0, 1], ['Tundra Clans', 67.0, 70.0, 2], ['Tunguska Clans', 62.0, 100.0, 1], ['Lena Clans', 62.0, 125.0, 1],
  ['Kolyma Clans', 66.0, 152.0, 2], ['Chukotka Clans', 66.0, 175.0, 2], ['Kamchatka Clans', 56.0, 159.0, 2], ['Amur Clans', 50.0, 133.0, 1],
  // ---- China's edges, Korea, Japan
  ['Gojoseon', 39.5, 125.0, 1], ['Buyeo', 44.0, 125.0, 2], ['Goguryeo', 41.0, 126.0, 2], ['Silla', 35.8, 128.8, 2],
  ['Emishi', 39.5, 141.0, 1], ['Kumaso', 32.0, 130.8, 2], ['Ezo Clans', 43.5, 143.0, 1],
  ['Baiyue', 26.0, 117.0, 1], ['Minyue', 26.5, 119.2, 2], ['Nanyue', 23.0, 113.0, 2], ['Dian', 25.0, 102.7, 1],
  ['Yelang', 26.5, 106.5, 2], ['Ba', 30.5, 107.5, 2], ['Shu', 30.7, 104.0, 1],
  // ---- Southeast Asia
  ['Funan', 11.0, 105.0, 1], ['Champa', 14.5, 108.8, 1], ['Pyu', 18.8, 95.3, 1], ['Dvaravati', 14.0, 100.5, 1],
  ['Tambralinga', 8.5, 99.9, 2], ['Langkasuka', 6.6, 101.3, 2], ['Kantoli', -1.0, 101.0, 2], ['Tarumanagara', -6.5, 107.0, 1],
  ['Holing', -7.0, 110.5, 2], ['Lesser Sunda Clans', -8.6, 120.0, 2], ['Kapuas Clans', 0.5, 112.0, 1], ['Kinabalu Clans', 5.5, 116.5, 2],
  ['Luzon Clans', 16.5, 121.0, 1], ['Visayan Clans', 10.5, 123.5, 2], ['Mindanao Clans', 7.5, 125.0, 2], ['Sulawesi Clans', -2.0, 120.5, 1],
  ['Maluku Clans', -3.3, 129.0, 2], ['Papua Clans', -5.0, 141.0, 1], ['Papua Highland Clans', -6.0, 145.0, 2], ['Formosa Clans', 23.7, 121.0, 2],
  ['Hainan Clans', 19.2, 109.7, 2], ['Annamite Clans', 14.5, 107.8, 2], ['Shan Hill Clans', 21.5, 98.5, 2], ['Arakan Clans', 20.0, 93.5, 2],
  ['Lao Hill Clans', 19.5, 102.5, 2], ['Isan Clans', 16.0, 103.5, 2],
  // ---- West, Central, East and Southern Africa
  ['Takrur', 16.5, -14.5, 1], ['Wagadu', 15.8, -8.0, 2], ['Tichitt', 18.4, -9.5, 2], ['Ahaggar Clans', 23.0, 5.5, 1],
  ['Tibesti Clans', 21.0, 17.5, 1], ['Kanem', 14.0, 14.5, 1], ['Sao', 11.5, 15.0, 2], ['Darfur Clans', 13.5, 24.5, 1],
  ['Kordofan Clans', 12.5, 30.0, 2], ['Nok', 9.5, 8.0, 1], ['Igbo-Ukwu', 6.0, 7.0, 2], ['Sahel Clans', 13.0, 8.5, 2],
  ['Forest Coast Clans', 6.5, -1.5, 1], ['Guinea Coast Clans', 9.5, -12.0, 1], ['Niger Delta Clans', 5.0, 6.0, 2],
  ['Congo Basin Clans', 0.0, 20.0, 1], ['Ubangi Clans', 4.0, 20.0, 2], ['Kasai Clans', -6.0, 22.0, 1], ['Kitara', -0.5, 31.5, 1],
  ['Rift Valley Clans', -1.0, 36.5, 1], ['Azanian Coast Clans', -6.0, 38.5, 1], ['Zambezi Clans', -15.5, 28.0, 1], ['Mapungubwe', -22.2, 29.4, 1],
  ['Kalahari Clans', -23.0, 22.0, 1], ['Cape Clans', -32.5, 20.0, 1], ['Namib Clans', -22.0, 16.0, 2], ['Bie Plateau Clans', -12.5, 17.0, 1],
  ['Madagascar Clans', -19.0, 46.5, 1], ['Horn Clans', 8.0, 47.5, 2],
  // ---- North America and the Arctic
  ['Thule', 68.0, -100.0, 1], ['Dorset', 63.0, -72.0, 1], ['Saqqaq', 64.5, -51.0, 1], ['Denali Clans', 64.0, -150.0, 1],
  ['Yukon Clans', 63.0, -137.0, 2], ['Northwest Coast Clans', 54.0, -129.0, 1], ['Columbia River Clans', 46.0, -120.0, 2],
  ['California Clans', 37.0, -120.0, 1], ['Great Basin Clans', 40.0, -116.0, 1], ['Fremont', 39.5, -111.5, 2],
  ['Ancestral Puebloans', 36.5, -108.5, 1], ['Hohokam', 33.3, -111.8, 1], ['Mogollon', 33.0, -108.5, 2], ['Plains Clans', 42.0, -101.0, 1],
  ['Northern Plains Clans', 49.0, -106.0, 2], ['Southern Plains Clans', 35.0, -100.0, 2], ['Mississippians', 36.0, -89.0, 1],
  ['Hopewell', 39.5, -83.0, 1], ['Great Lakes Clans', 45.5, -84.5, 1], ['Eastern Woodland Clans', 42.0, -75.0, 1],
  ['Appalachian Clans', 35.0, -83.0, 2], ['Calusa', 26.8, -81.5, 1], ['Gulf Coast Clans', 31.0, -92.0, 2],
  ['Hudson Bay Clans', 55.0, -87.0, 1], ['Labrador Clans', 53.5, -62.0, 2], ['Saint Lawrence Clans', 47.5, -71.5, 1],
  ['Boreal Clans', 56.0, -110.0, 1], ['Mackenzie Clans', 63.0, -122.0, 2], ['Beothuk', 48.7, -56.0, 1],
  // ---- Mesoamerica and the Caribbean
  ['Olmecs', 18.1, -94.5, 1], ['Teotihuacanos', 19.7, -98.8, 1], ['Oaxaca Clans', 17.0, -96.7, 2], ['Michoacan Clans', 19.5, -101.5, 2],
  ['Northern Desert Clans', 26.0, -104.0, 1], ['Sonora Clans', 30.0, -110.5, 2], ['Isthmus Clans', 12.5, -85.5, 1],
  ['Panama Clans', 8.5, -80.0, 2], ['Antilles Clans', 19.0, -72.5, 1], ['Cuban Clans', 21.8, -79.5, 2],
  // ---- South America
  ['Chavin', -9.6, -77.2, 1], ['Moche', -8.1, -79.0, 1], ['Nazca', -14.8, -75.1, 1], ['Tiwanaku', -16.55, -68.67, 1],
  ['Wari', -13.06, -74.2, 2], ['Muisca', 5.0, -73.5, 1], ['Tairona', 11.0, -74.0, 1], ['Valdivia', -1.9, -80.2, 1],
  ['Amazon Clans', -3.5, -65.0, 1], ['Upper Amazon Clans', -6.0, -74.0, 2], ['Marajoara', -0.8, -49.5, 1], ['Tapajos', -2.4, -54.7, 2],
  ['Xingu Clans', -11.0, -53.0, 1], ['Orinoco Clans', 7.0, -65.0, 1], ['Guiana Clans', 4.5, -57.0, 1], ['Caatinga Clans', -8.0, -40.0, 1],
  ['Atlantic Forest Clans', -21.0, -43.0, 1], ['Pantanal Clans', -18.0, -57.0, 2], ['Gran Chaco Clans', -23.0, -61.0, 1],
  ['Parana Clans', -26.0, -55.0, 1], ['Pampas Clans', -35.0, -61.0, 1], ['Araucania Clans', -38.5, -72.5, 1],
  ['Atacama Clans', -23.0, -68.5, 2], ['Patagonia Clans', -44.0, -69.0, 1], ['Tierra del Fuego Clans', -53.5, -68.5, 2],
  // ---- Australia and New Zealand
  ['Arnhem Clans', -13.0, 134.0, 1], ['Kimberley Clans', -17.0, 126.0, 1], ['Cape York Clans', -14.5, 143.0, 1],
  ['Pilbara Clans', -22.0, 118.5, 1], ['Great Desert Clans', -24.0, 129.0, 1], ['Lake Eyre Clans', -28.0, 137.5, 2],
  ['Coral Coast Clans', -21.0, 147.5, 1], ['Murray River Clans', -34.5, 142.5, 1], ['Blue Mountain Clans', -33.5, 150.2, 1],
  ['Swan River Clans', -31.9, 116.0, 1], ['Nullarbor Clans', -31.0, 128.5, 2], ['Tasmania Clans', -42.0, 146.5, 1],
  ['Gulf Country Clans', -17.5, 139.5, 2], ['Aotearoa Clans', -38.0, 176.0, 1], ['Southern Alps Clans', -44.0, 170.5, 2],
];
