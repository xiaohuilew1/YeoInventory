// Countries for the phone dropdowns and the nationality list: [name, ISO alpha-2 code, calling code, ISO 3166-1 alpha-3 code].
// The phone is saved in E.164 form: + calling code + the number (e.g. +60123456789).
// Nationality is saved as the alpha-3 code (MYS, IDN, BGD); the forms show the country name.
export type Country = [name: string, iso: string, dial: string, alpha3: string];

export const countries: Country[] = [
  ['Afghanistan', 'AF', '93', 'AFG'], ['Albania', 'AL', '355', 'ALB'], ['Algeria', 'DZ', '213', 'DZA'], ['American Samoa', 'AS', '1684', 'ASM'],
  ['Andorra', 'AD', '376', 'AND'], ['Angola', 'AO', '244', 'AGO'], ['Anguilla', 'AI', '1264', 'AIA'], ['Antigua and Barbuda', 'AG', '1268', 'ATG'],
  ['Argentina', 'AR', '54', 'ARG'], ['Armenia', 'AM', '374', 'ARM'], ['Aruba', 'AW', '297', 'ABW'], ['Australia', 'AU', '61', 'AUS'],
  ['Austria', 'AT', '43', 'AUT'], ['Azerbaijan', 'AZ', '994', 'AZE'], ['Bahamas', 'BS', '1242', 'BHS'], ['Bahrain', 'BH', '973', 'BHR'],
  ['Bangladesh', 'BD', '880', 'BGD'], ['Barbados', 'BB', '1246', 'BRB'], ['Belarus', 'BY', '375', 'BLR'], ['Belgium', 'BE', '32', 'BEL'],
  ['Belize', 'BZ', '501', 'BLZ'], ['Benin', 'BJ', '229', 'BEN'], ['Bermuda', 'BM', '1441', 'BMU'], ['Bhutan', 'BT', '975', 'BTN'],
  ['Bolivia', 'BO', '591', 'BOL'], ['Bosnia and Herzegovina', 'BA', '387', 'BIH'], ['Botswana', 'BW', '267', 'BWA'], ['Brazil', 'BR', '55', 'BRA'],
  ['British Virgin Islands', 'VG', '1284', 'VGB'], ['Brunei', 'BN', '673', 'BRN'], ['Bulgaria', 'BG', '359', 'BGR'], ['Burkina Faso', 'BF', '226', 'BFA'],
  ['Burundi', 'BI', '257', 'BDI'], ['Cambodia', 'KH', '855', 'KHM'], ['Cameroon', 'CM', '237', 'CMR'], ['Canada', 'CA', '1', 'CAN'],
  ['Cape Verde', 'CV', '238', 'CPV'], ['Cayman Islands', 'KY', '1345', 'CYM'], ['Central African Republic', 'CF', '236', 'CAF'], ['Chad', 'TD', '235', 'TCD'],
  ['Chile', 'CL', '56', 'CHL'], ['China', 'CN', '86', 'CHN'], ['Colombia', 'CO', '57', 'COL'], ['Comoros', 'KM', '269', 'COM'],
  ['Congo', 'CG', '242', 'COG'], ['Congo (DR)', 'CD', '243', 'COD'], ['Cook Islands', 'CK', '682', 'COK'], ['Costa Rica', 'CR', '506', 'CRI'],
  ['Côte d’Ivoire', 'CI', '225', 'CIV'], ['Croatia', 'HR', '385', 'HRV'], ['Cuba', 'CU', '53', 'CUB'], ['Curaçao', 'CW', '599', 'CUW'],
  ['Cyprus', 'CY', '357', 'CYP'], ['Czechia', 'CZ', '420', 'CZE'], ['Denmark', 'DK', '45', 'DNK'], ['Djibouti', 'DJ', '253', 'DJI'],
  ['Dominica', 'DM', '1767', 'DMA'], ['Dominican Republic', 'DO', '1809', 'DOM'], ['Ecuador', 'EC', '593', 'ECU'], ['Egypt', 'EG', '20', 'EGY'],
  ['El Salvador', 'SV', '503', 'SLV'], ['Equatorial Guinea', 'GQ', '240', 'GNQ'], ['Eritrea', 'ER', '291', 'ERI'], ['Estonia', 'EE', '372', 'EST'],
  ['Eswatini', 'SZ', '268', 'SWZ'], ['Ethiopia', 'ET', '251', 'ETH'], ['Falkland Islands', 'FK', '500', 'FLK'], ['Faroe Islands', 'FO', '298', 'FRO'],
  ['Fiji', 'FJ', '679', 'FJI'], ['Finland', 'FI', '358', 'FIN'], ['France', 'FR', '33', 'FRA'], ['French Guiana', 'GF', '594', 'GUF'],
  ['French Polynesia', 'PF', '689', 'PYF'], ['Gabon', 'GA', '241', 'GAB'], ['Gambia', 'GM', '220', 'GMB'], ['Georgia', 'GE', '995', 'GEO'],
  ['Germany', 'DE', '49', 'DEU'], ['Ghana', 'GH', '233', 'GHA'], ['Gibraltar', 'GI', '350', 'GIB'], ['Greece', 'GR', '30', 'GRC'],
  ['Greenland', 'GL', '299', 'GRL'], ['Grenada', 'GD', '1473', 'GRD'], ['Guadeloupe', 'GP', '590', 'GLP'], ['Guam', 'GU', '1671', 'GUM'],
  ['Guatemala', 'GT', '502', 'GTM'], ['Guinea', 'GN', '224', 'GIN'], ['Guinea-Bissau', 'GW', '245', 'GNB'], ['Guyana', 'GY', '592', 'GUY'],
  ['Haiti', 'HT', '509', 'HTI'], ['Honduras', 'HN', '504', 'HND'], ['Hong Kong', 'HK', '852', 'HKG'], ['Hungary', 'HU', '36', 'HUN'],
  ['Iceland', 'IS', '354', 'ISL'], ['India', 'IN', '91', 'IND'], ['Indonesia', 'ID', '62', 'IDN'], ['Iran', 'IR', '98', 'IRN'],
  ['Iraq', 'IQ', '964', 'IRQ'], ['Ireland', 'IE', '353', 'IRL'], ['Israel', 'IL', '972', 'ISR'], ['Italy', 'IT', '39', 'ITA'],
  ['Jamaica', 'JM', '1876', 'JAM'], ['Japan', 'JP', '81', 'JPN'], ['Jordan', 'JO', '962', 'JOR'], ['Kazakhstan', 'KZ', '7', 'KAZ'],
  ['Kenya', 'KE', '254', 'KEN'], ['Kiribati', 'KI', '686', 'KIR'], ['Kosovo', 'XK', '383', 'XKX'], ['Kuwait', 'KW', '965', 'KWT'],
  ['Kyrgyzstan', 'KG', '996', 'KGZ'], ['Laos', 'LA', '856', 'LAO'], ['Latvia', 'LV', '371', 'LVA'], ['Lebanon', 'LB', '961', 'LBN'],
  ['Lesotho', 'LS', '266', 'LSO'], ['Liberia', 'LR', '231', 'LBR'], ['Libya', 'LY', '218', 'LBY'], ['Liechtenstein', 'LI', '423', 'LIE'],
  ['Lithuania', 'LT', '370', 'LTU'], ['Luxembourg', 'LU', '352', 'LUX'], ['Macau', 'MO', '853', 'MAC'], ['Madagascar', 'MG', '261', 'MDG'],
  ['Malawi', 'MW', '265', 'MWI'], ['Malaysia', 'MY', '60', 'MYS'], ['Maldives', 'MV', '960', 'MDV'], ['Mali', 'ML', '223', 'MLI'],
  ['Malta', 'MT', '356', 'MLT'], ['Marshall Islands', 'MH', '692', 'MHL'], ['Martinique', 'MQ', '596', 'MTQ'], ['Mauritania', 'MR', '222', 'MRT'],
  ['Mauritius', 'MU', '230', 'MUS'], ['Mexico', 'MX', '52', 'MEX'], ['Micronesia', 'FM', '691', 'FSM'], ['Moldova', 'MD', '373', 'MDA'],
  ['Monaco', 'MC', '377', 'MCO'], ['Mongolia', 'MN', '976', 'MNG'], ['Montenegro', 'ME', '382', 'MNE'], ['Montserrat', 'MS', '1664', 'MSR'],
  ['Morocco', 'MA', '212', 'MAR'], ['Mozambique', 'MZ', '258', 'MOZ'], ['Myanmar', 'MM', '95', 'MMR'], ['Namibia', 'NA', '264', 'NAM'],
  ['Nauru', 'NR', '674', 'NRU'], ['Nepal', 'NP', '977', 'NPL'], ['Netherlands', 'NL', '31', 'NLD'], ['New Caledonia', 'NC', '687', 'NCL'],
  ['New Zealand', 'NZ', '64', 'NZL'], ['Nicaragua', 'NI', '505', 'NIC'], ['Niger', 'NE', '227', 'NER'], ['Nigeria', 'NG', '234', 'NGA'],
  ['North Korea', 'KP', '850', 'PRK'], ['North Macedonia', 'MK', '389', 'MKD'], ['Northern Mariana Islands', 'MP', '1670', 'MNP'], ['Norway', 'NO', '47', 'NOR'],
  ['Oman', 'OM', '968', 'OMN'], ['Pakistan', 'PK', '92', 'PAK'], ['Palau', 'PW', '680', 'PLW'], ['Palestine', 'PS', '970', 'PSE'],
  ['Panama', 'PA', '507', 'PAN'], ['Papua New Guinea', 'PG', '675', 'PNG'], ['Paraguay', 'PY', '595', 'PRY'], ['Peru', 'PE', '51', 'PER'],
  ['Philippines', 'PH', '63', 'PHL'], ['Poland', 'PL', '48', 'POL'], ['Portugal', 'PT', '351', 'PRT'], ['Puerto Rico', 'PR', '1787', 'PRI'],
  ['Qatar', 'QA', '974', 'QAT'], ['Réunion', 'RE', '262', 'REU'], ['Romania', 'RO', '40', 'ROU'], ['Russia', 'RU', '7', 'RUS'],
  ['Rwanda', 'RW', '250', 'RWA'], ['Saint Kitts and Nevis', 'KN', '1869', 'KNA'], ['Saint Lucia', 'LC', '1758', 'LCA'], ['Saint Vincent and the Grenadines', 'VC', '1784', 'VCT'],
  ['Samoa', 'WS', '685', 'WSM'], ['San Marino', 'SM', '378', 'SMR'], ['São Tomé and Príncipe', 'ST', '239', 'STP'], ['Saudi Arabia', 'SA', '966', 'SAU'],
  ['Senegal', 'SN', '221', 'SEN'], ['Serbia', 'RS', '381', 'SRB'], ['Seychelles', 'SC', '248', 'SYC'], ['Sierra Leone', 'SL', '232', 'SLE'],
  ['Singapore', 'SG', '65', 'SGP'], ['Sint Maarten', 'SX', '1721', 'SXM'], ['Slovakia', 'SK', '421', 'SVK'], ['Slovenia', 'SI', '386', 'SVN'],
  ['Solomon Islands', 'SB', '677', 'SLB'], ['Somalia', 'SO', '252', 'SOM'], ['South Africa', 'ZA', '27', 'ZAF'], ['South Korea', 'KR', '82', 'KOR'],
  ['South Sudan', 'SS', '211', 'SSD'], ['Spain', 'ES', '34', 'ESP'], ['Sri Lanka', 'LK', '94', 'LKA'], ['Sudan', 'SD', '249', 'SDN'],
  ['Suriname', 'SR', '597', 'SUR'], ['Sweden', 'SE', '46', 'SWE'], ['Switzerland', 'CH', '41', 'CHE'], ['Syria', 'SY', '963', 'SYR'],
  ['Taiwan', 'TW', '886', 'TWN'], ['Tajikistan', 'TJ', '992', 'TJK'], ['Tanzania', 'TZ', '255', 'TZA'], ['Thailand', 'TH', '66', 'THA'],
  ['Timor-Leste', 'TL', '670', 'TLS'], ['Togo', 'TG', '228', 'TGO'], ['Tonga', 'TO', '676', 'TON'], ['Trinidad and Tobago', 'TT', '1868', 'TTO'],
  ['Tunisia', 'TN', '216', 'TUN'], ['Turkey', 'TR', '90', 'TUR'], ['Turkmenistan', 'TM', '993', 'TKM'], ['Turks and Caicos Islands', 'TC', '1649', 'TCA'],
  ['Tuvalu', 'TV', '688', 'TUV'], ['Uganda', 'UG', '256', 'UGA'], ['Ukraine', 'UA', '380', 'UKR'], ['United Arab Emirates', 'AE', '971', 'ARE'],
  ['United Kingdom', 'GB', '44', 'GBR'], ['United States', 'US', '1', 'USA'], ['Uruguay', 'UY', '598', 'URY'], ['US Virgin Islands', 'VI', '1340', 'VIR'],
  ['Uzbekistan', 'UZ', '998', 'UZB'], ['Vanuatu', 'VU', '678', 'VUT'], ['Vatican City', 'VA', '39', 'VAT'], ['Venezuela', 'VE', '58', 'VEN'],
  ['Vietnam', 'VN', '84', 'VNM'], ['Yemen', 'YE', '967', 'YEM'], ['Zambia', 'ZM', '260', 'ZMB'], ['Zimbabwe', 'ZW', '263', 'ZWE'],
];

// look a country up by its ISO code (MY, SG, ...)
export const countryOf = (iso: string) => countries.find(c => c[1] === iso);

// look a country up by its alpha-3 code (MYS, SGP, ...), and the name a nationality code is shown as (MYS → Malaysia)
export const countryByAlpha3 = (code: string) => countries.find(c => c[3] === code);
export const nationalityName = (code: string) => countryByAlpha3(code)?.[0] ?? code;

// the nationality list: Malaysia first, then every other country by name
export const nationalities = [...countries.filter(c => c[3] === 'MYS'), ...countries.filter(c => c[3] !== 'MYS')].map(c => ({ code: c[3], name: c[0] }));

// countries whose name (or calling code) matches what was typed in the search box
export function searchCountries(text: string) {
  const q = text.trim().toLowerCase().replace(/^\+/, '');
  if (!q) return countries;
  const found = countries.filter(([name, iso, dial]) => name.toLowerCase().includes(q) || iso.toLowerCase() === q || dial.startsWith(q));
  // names that start with the text come first ("ma" → Madagascar, Malaysia … before Guatemala)
  return [...found.filter(c => c[0].toLowerCase().startsWith(q)), ...found.filter(c => !c[0].toLowerCase().startsWith(q))];
}

// show a saved E.164 number with a space after the calling code: "+60123456789" → "+60 123456789"
export function showPhone(e164: string) {
  const digits = e164.replace(/^\+/, '');
  const dial = countries.map(c => c[2]).filter(d => digits.startsWith(d)).sort((a, b) => b.length - a.length)[0];
  return dial ? `+${dial} ${digits.slice(dial.length)}` : e164;
}
