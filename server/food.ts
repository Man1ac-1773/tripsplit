/**
 * Signature local dishes by region, used for "what to eat" suggestions at each
 * stop. A small curated table rather than an LLM or a live API: it is
 * instant, free, works offline and never makes something up. Keys are
 * ISO 3166-2 subdivision codes (Indian states and union territories) and
 * ISO 3166-1 country codes as a fallback.
 */
export interface LocalFood {
  region: string;
  dishes: string[];
}

const IN: Record<string, LocalFood> = {
  'IN-AN': { region: 'Andaman & Nicobar', dishes: ['Grilled lobster', 'Fish curry with rice', 'Coconut prawn curry', 'Crab masala'] },
  'IN-AP': { region: 'Andhra Pradesh', dishes: ['Andhra meals', 'Gongura pachadi', 'Pesarattu', 'Pulihora', 'Natu kodi pulusu'] },
  'IN-AR': { region: 'Arunachal Pradesh', dishes: ['Thukpa', 'Momos', 'Pika pila', 'Apong (rice beer)'] },
  'IN-AS': { region: 'Assam', dishes: ['Masor tenga', 'Khar', 'Pitha', 'Duck with ash gourd', 'Assam tea'] },
  'IN-BR': { region: 'Bihar', dishes: ['Litti chokha', 'Sattu paratha', 'Thekua', 'Khaja', 'Champaran mutton'] },
  'IN-CH': { region: 'Chandigarh', dishes: ['Chole bhature', 'Amritsari kulcha', 'Butter chicken', 'Lassi'] },
  'IN-CT': { region: 'Chhattisgarh', dishes: ['Chila', 'Fara', 'Muthia', 'Bafauri'] },
  'IN-DH': { region: 'Dadra & Nagar Haveli and Daman & Diu', dishes: ['Fish curry', 'Ubadiyu', 'Papdi chaat', 'Prawn fry'] },
  'IN-DL': { region: 'Delhi', dishes: ['Chole bhature', 'Butter chicken', 'Parathas at Paranthe Wali Gali', 'Chaat', 'Nihari', 'Daulat ki chaat'] },
  'IN-GA': { region: 'Goa', dishes: ['Goan fish curry', 'Pork vindaloo', 'Xacuti', 'Bebinca', 'Prawn balchão', 'Poi bread'] },
  'IN-GJ': { region: 'Gujarat', dishes: ['Gujarati thali', 'Dhokla', 'Khandvi', 'Undhiyu', 'Fafda-jalebi', 'Thepla'] },
  'IN-HP': { region: 'Himachal Pradesh', dishes: ['Siddu', 'Dham', 'Chha gosht', 'Babru', 'Trout'] },
  'IN-HR': { region: 'Haryana', dishes: ['Bajra roti with white butter', 'Kadhi pakora', 'Singri ki sabzi', 'Lassi'] },
  'IN-JH': { region: 'Jharkhand', dishes: ['Dhuska', 'Rugra', 'Litti chokha', 'Thekua'] },
  'IN-JK': { region: 'Jammu & Kashmir', dishes: ['Rogan josh', 'Wazwan', 'Yakhni', 'Kahwa', 'Gushtaba', 'Rajma chawal'] },
  'IN-KA': { region: 'Karnataka', dishes: ['Bisi bele bath', 'Mysore masala dosa', 'Ragi mudde', 'Mysore pak', 'Neer dosa', 'Mangalorean fish curry'] },
  'IN-KL': { region: 'Kerala', dishes: ['Kerala sadya', 'Appam with stew', 'Karimeen pollichathu', 'Puttu and kadala', 'Malabar biryani', 'Banana chips'] },
  'IN-LA': { region: 'Ladakh', dishes: ['Thukpa', 'Momos', 'Skyu', 'Butter tea', 'Khambir bread'] },
  'IN-MH': { region: 'Maharashtra', dishes: ['Vada pav', 'Misal pav', 'Pav bhaji', 'Puran poli', 'Kolhapuri mutton', 'Modak'] },
  'IN-ML': { region: 'Meghalaya', dishes: ['Jadoh', 'Dohneiiong', 'Tungrymbai', 'Pukhlein'] },
  'IN-MN': { region: 'Manipur', dishes: ['Eromba', 'Chak-hao kheer', 'Singju', 'Kangshoi'] },
  'IN-MP': { region: 'Madhya Pradesh', dishes: ['Poha-jalebi', 'Bhutte ka kees', 'Dal bafla', 'Sabudana khichdi', 'Mawa bati'] },
  'IN-MZ': { region: 'Mizoram', dishes: ['Bai', 'Vawksa rep', 'Koat pitha', 'Sawchiar'] },
  'IN-NL': { region: 'Nagaland', dishes: ['Smoked pork with bamboo shoot', 'Axone', 'Galho', 'Raja mircha chutney'] },
  'IN-OR': { region: 'Odisha', dishes: ['Dalma', 'Pakhala bhata', 'Chhena poda', 'Rasagola', 'Machha besara'] },
  'IN-PB': { region: 'Punjab', dishes: ['Sarson da saag with makki di roti', 'Amritsari kulcha', 'Chole', 'Lassi', 'Amritsari fish'] },
  'IN-PY': { region: 'Puducherry', dishes: ['Creole fish curry', 'Kadugu yerra (prawn)', 'Croissants and French bakes', 'Meen kuzhambu'] },
  'IN-RJ': { region: 'Rajasthan', dishes: ['Dal baati churma', 'Laal maas', 'Gatte ki sabzi', 'Ker sangri', 'Pyaaz kachori', 'Ghevar'] },
  'IN-SK': { region: 'Sikkim', dishes: ['Momos', 'Thukpa', 'Phagshapa', 'Gundruk', 'Sel roti'] },
  'IN-TG': { region: 'Telangana', dishes: ['Hyderabadi biryani', 'Haleem', 'Mirchi ka salan', 'Qubani ka meetha', 'Osmania biscuits'] },
  'IN-TN': { region: 'Tamil Nadu', dishes: ['Idli, dosa and filter coffee', 'Chettinad chicken', 'Pongal', 'Kothu parotta', 'Jigarthanda'] },
  'IN-TR': { region: 'Tripura', dishes: ['Mui borok', 'Chakhwi', 'Berma chutney', 'Wahan mosdeng'] },
  'IN-UP': { region: 'Uttar Pradesh', dishes: ['Lucknowi biryani', 'Galouti kebab', 'Banarasi chaat', 'Agra petha', 'Kachori-sabzi', 'Malaiyyo'] },
  'IN-UT': { region: 'Uttarakhand', dishes: ['Kafuli', 'Aloo ke gutke', 'Bhatt ki churkani', 'Bal mithai', 'Jhangora kheer'] },
  'IN-WB': { region: 'West Bengal', dishes: ['Macher jhol', 'Kosha mangsho', 'Kolkata biryani', 'Rosogolla', 'Mishti doi', 'Kathi roll'] },
};

const COUNTRIES: Record<string, LocalFood> = {
  BD: { region: 'Bangladesh', dishes: ['Hilsa curry', 'Kacchi biryani', 'Bhuna khichuri', 'Pitha'] },
  BT: { region: 'Bhutan', dishes: ['Ema datshi', 'Momos', 'Red rice', 'Suja (butter tea)'] },
  NP: { region: 'Nepal', dishes: ['Dal bhat', 'Momos', 'Thakali thali', 'Sel roti'] },
  LK: { region: 'Sri Lanka', dishes: ['Rice and curry', 'Hoppers', 'Kottu roti', 'Lamprais'] },
  TH: { region: 'Thailand', dishes: ['Pad thai', 'Tom yum', 'Green curry', 'Mango sticky rice'] },
  SG: { region: 'Singapore', dishes: ['Hainanese chicken rice', 'Chilli crab', 'Laksa', 'Kaya toast'] },
  MY: { region: 'Malaysia', dishes: ['Nasi lemak', 'Roti canai', 'Char kway teow', 'Satay'] },
  ID: { region: 'Indonesia', dishes: ['Nasi goreng', 'Rendang', 'Satay', 'Gado-gado'] },
  VN: { region: 'Vietnam', dishes: ['Pho', 'Banh mi', 'Bun cha', 'Goi cuon'] },
  JP: { region: 'Japan', dishes: ['Sushi', 'Ramen', 'Okonomiyaki', 'Tempura'] },
  AE: { region: 'United Arab Emirates', dishes: ['Shawarma', 'Al harees', 'Luqaimat', 'Machboos'] },
  FR: { region: 'France', dishes: ['Croissants', 'Coq au vin', 'Crêpes', 'Ratatouille'] },
  IT: { region: 'Italy', dishes: ['Neapolitan pizza', 'Fresh pasta', 'Risotto', 'Gelato'] },
  ES: { region: 'Spain', dishes: ['Paella', 'Tapas', 'Tortilla española', 'Churros'] },
  GB: { region: 'United Kingdom', dishes: ['Fish and chips', 'Full English breakfast', 'Sunday roast', 'Scones with cream tea'] },
  US: { region: 'United States', dishes: ['Burgers', 'Barbecue', 'New York pizza', 'Pancakes'] },
  TR: { region: 'Türkiye', dishes: ['Kebabs', 'Meze', 'Baklava', 'Turkish breakfast'] },
};

/** Looks up dishes for a subdivision code like "IN-RJ", falling back to its country. */
export function localFood(subdivision: string | null, country: string | null): LocalFood | null {
  const sub = subdivision?.toUpperCase() ?? '';
  return IN[sub] ?? COUNTRIES[country?.toUpperCase() ?? sub.slice(0, 2)] ?? null;
}
