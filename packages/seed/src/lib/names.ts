// Name pools for FICTIONAL people. Names are assembled by randomly combining a
// first name and a surname, then checked against the denylist of famous real
// footballers (denylist.ts). No pool entry is meant to identify a real person.

export type Pool = { first: readonly string[]; last: readonly string[] };

const ENGLISH: Pool = {
  first: [
    'Jack', 'Harry', 'Oliver', 'Callum', 'Lewis', 'Kieran', 'Ryan', 'Liam', 'Connor', 'Josh', 'Jamie', 'Ben',
    'Tom', 'Danny', 'Sam', 'Owen', 'Reece', 'Tyler', 'Aaron', 'Ethan', 'Joe', 'Alfie', 'Archie', 'Charlie',
    'Elliot', 'Freddie', 'George', 'Jordan', 'Kyle', 'Mason', 'Nathan', 'Rhys', 'Scott', 'Toby', 'Will', 'Zak',
    'Dominic', 'Jacob', 'Luke', 'Max', 'Adam', 'Bradley', 'Curtis', 'Dexter', 'Ellis', 'Finley', 'Jayden', 'Morgan',
  ],
  last: [
    'Ashworth', 'Bramley', 'Calloway', 'Danvers', 'Ellison', 'Fairclough', 'Garside', 'Hartley', 'Ingram', 'Jarvis',
    'Kettering', 'Lomax', 'Marsden', 'Newbold', 'Oakley', 'Pendleton', 'Radcliffe', 'Sowerby', 'Thackeray',
    'Underwood', 'Varley', 'Whitlock', 'Yardley', 'Brindle', 'Cottam', 'Dunmore', 'Eccleston', 'Fenwick', 'Gillard',
    'Holroyd', 'Kershaw', 'Lambeth', 'Mottram', 'Norcliffe', 'Ormerod', 'Pilling', 'Rowntree', 'Stainton',
    'Tunstall', 'Wardle', 'Allsop', 'Bickerstaff', 'Catterall', 'Dyson', 'Hebden', 'Kitching', 'Lister', 'Midgley',
    'Pickles', 'Sutcliffe', 'Thornber', 'Wolstenholme', 'Brearley', 'Crowther', 'Greenhalgh', 'Haworth',
  ],
};

const IRISH: Pool = {
  first: ['Cian', 'Darragh', 'Eoin', 'Ronan', 'Seán', 'Cillian', 'Oisín', 'Niall', 'Fionn', 'Conor', 'Shane', 'Declan', 'Padraig', 'Ciarán'],
  last: [
    'Brennan', 'Callaghan', 'Fitzgerald', 'Hennessy', 'Kavanagh', 'Lynch', 'Mulvey', 'Nolan', "O'Driscoll", 'Quinlan',
    'Redmond', 'Sheehan', 'Whelan', 'Cassidy', 'Donnelly', 'Farrell', 'Geraghty', "Mac Giolla", 'Tobin', 'Moynihan',
  ],
};

const AMERICAN: Pool = {
  first: ['Tyler', 'Brandon', 'Caleb', 'Cody', 'Dylan', 'Garrett', 'Hunter', 'Logan', 'Parker', 'Wyatt', 'Cole', 'Austin', 'Chase', 'Trent'],
  last: [
    'Bennett', 'Carver', 'Ellsworth', 'Grayson', 'Hollis', 'Jennings', 'Kowalski', 'Mercer', 'Prescott', 'Sutton',
    'Whitaker', 'Ramsdell', 'Calhoun', 'Delaney', 'Easton', 'Hargrove', 'Lockhart', 'Pruitt',
  ],
};

const SPANISH_FIRST = [
  'Adrián', 'Álvaro', 'Alejandro', 'Borja', 'Carlos', 'Daniel', 'Diego', 'Eduardo', 'Fernando', 'Gonzalo', 'Hugo',
  'Iker', 'Íñigo', 'Javier', 'Jorge', 'José', 'Juan', 'Lucas', 'Luis', 'Manuel', 'Marcos', 'Mario', 'Martín',
  'Miguel', 'Óscar', 'Pablo', 'Pedro', 'Rafael', 'Rubén', 'Samuel', 'Sergio', 'Unai', 'Víctor', 'Aitor', 'Jon',
  'Asier', 'Mikel', 'Ander', 'Héctor', 'Joaquín', 'Ismael', 'Alberto', 'Ángel', 'Enrique', 'Gabriel', 'Nicolás',
  'Raúl', 'Jaime', 'Guillermo', 'Rodrigo', 'Bruno', 'Marc', 'Pol', 'Arnau', 'Jordi', 'Xavier', 'Eric', 'Izan',
];
const SPANISH_LAST = [
  'García', 'Martínez', 'López', 'Sánchez', 'Pérez', 'Gómez', 'Ruiz', 'Hernández', 'Díaz', 'Moreno', 'Muñoz',
  'Álvarez', 'Romero', 'Navarro', 'Domínguez', 'Vázquez', 'Gil', 'Serrano', 'Blanco', 'Molina', 'Morales',
  'Ortega', 'Delgado', 'Castro', 'Ortiz', 'Rubio', 'Marín', 'Sanz', 'Iglesias', 'Medina', 'Garrido', 'Cortés',
  'Castillo', 'Lozano', 'Guerrero', 'Cano', 'Prieto', 'Méndez', 'Calvo', 'Gallego', 'León', 'Herrera', 'Peña',
  'Cabrera', 'Campos', 'Vega', 'Fuentes', 'Carrasco', 'Caballero', 'Nieto', 'Aguilar', 'Pascual', 'Herrero',
  'Lorenzo', 'Hidalgo', 'Montero', 'Ibáñez', 'Giménez', 'Ferrer', 'Durán', 'Benítez', 'Mora', 'Vicente', 'Arias',
  'Carmona', 'Crespo', 'Román', 'Pastor', 'Soto', 'Sáez', 'Velasco', 'Moya', 'Soler', 'Parra', 'Esteban',
  'Gallardo', 'Pardo', 'Merino', 'Espinosa', 'Izquierdo', 'Lara', 'Rivas', 'Arroyo', 'Redondo', 'Camacho',
  'Otero', 'Luque', 'Galán', 'Montes', 'Sierra', 'Segura', 'Carrillo', 'Soriano', 'Bermejo', 'Quintana',
  'Arrieta', 'Goikoetxea', 'Larrazabal', 'Urrutia', 'Olaizola', 'Arregi', 'Mendizabal', 'Aranburu', 'Etxeberria',
  'Puig', 'Roca', 'Vilanova', 'Casals', 'Ferrán', 'Rovira', 'Riera', 'Fontanals', 'Bustos', 'Valcárcel',
];
const SPANISH: Pool = { first: SPANISH_FIRST, last: SPANISH_LAST };

const RIOPLATENSE: Pool = {
  first: [
    'Facundo', 'Matías', 'Nicolás', 'Agustín', 'Gastón', 'Joaquín', 'Franco', 'Santiago', 'Tomás', 'Valentín',
    'Ezequiel', 'Leandro', 'Maximiliano', 'Rodrigo', 'Emiliano', 'Ignacio', 'Federico', 'Gonzalo', 'Lisandro',
    'Bautista', 'Thiago', 'Mauro', 'Brian', 'Germán',
  ],
  last: [
    'Benedetto', 'Bianchi', 'Ferraro', 'Lombardi', 'Rinaldi', 'Acosta', 'Medina', 'Sosa', 'Ledesma', 'Villalba',
    'Correa', 'Godoy', 'Quiroga', 'Ojeda', 'Paredes', 'Figueroa', 'Bustamante', 'Cáceres', 'Olivera', 'Pereyra',
    'Rossetti', 'Barrios', 'Maidana', 'Arrúa', 'Bentancor', 'Techera', 'Larrosa', 'Zabala',
  ],
};

const ANDEAN_MEX: Pool = {
  first: [
    'Andrés', 'Camilo', 'Duván', 'Jhon', 'Yerson', 'Wílmar', 'Sebastián', 'Julián', 'Esteban', 'Héctor', 'Jesús',
    'Ulises', 'Érick', 'Alexis', 'Brayan', 'Kevin', 'Cristian', 'Iván',
  ],
  last: [
    'Valencia', 'Mosquera', 'Murillo', 'Palacios', 'Rentería', 'Cuesta', 'Zapata', 'Arboleda', 'Quiñones', 'Mina',
    'Hurtado', 'Castañeda', 'Ochoa', 'Salcedo', 'Villaseñor', 'Montoya', 'Orozco', 'Treviño', 'Cervantes', 'Zúñiga',
  ],
};

const LUSOPHONE: Pool = {
  first: [
    'João', 'Pedro', 'Tiago', 'Rui', 'Nuno', 'Bruno', 'André', 'Diogo', 'Gonçalo', 'Rafael', 'Ricardo', 'Vitor',
    'Fábio', 'Miguel', 'Gabriel', 'Lucas', 'Matheus', 'Caio', 'Felipe', 'Renan', 'Igor', 'Wesley', 'Douglas',
    'Leonardo', 'Guilherme', 'Murilo', 'Henrique', 'Otávio', 'Davi', 'Samuel',
  ],
  last: [
    'Silva', 'Santos', 'Oliveira', 'Souza', 'Costa', 'Pereira', 'Almeida', 'Ferreira', 'Rodrigues', 'Carvalho',
    'Gomes', 'Martins', 'Araújo', 'Barbosa', 'Ribeiro', 'Lima', 'Teixeira', 'Moreira', 'Cardoso', 'Nascimento',
    'Rocha', 'Monteiro', 'Correia', 'Pinto', 'Fonseca', 'Batista', 'Freitas', 'Cunha', 'Duarte', 'Tavares',
    'Sequeira', 'Azevedo', 'Brandão', 'Macedo', 'Quaresma', 'Valadares', 'Peixoto', 'Bragança',
  ],
};

const FRENCH: Pool = {
  first: [
    'Baptiste', 'Clément', 'Mathis', 'Hugo', 'Lucas', 'Maxime', 'Théo', 'Jules', 'Yanis', 'Romain', 'Quentin',
    'Bastien', 'Florian', 'Adrien', 'Enzo', 'Nathan', 'Rayan', 'Malik', 'Ibrahim', 'Moussa', 'Corentin', 'Loïc',
    'Valentin', 'Axel', 'Dylan', 'Kylian', 'Nolan', 'Sofiane',
  ],
  last: [
    'Lefèvre', 'Moreau', 'Girard', 'Bonnet', 'Dupont', 'Lambert', 'Fontaine', 'Rousseau', 'Faure', 'Mercier',
    'Guérin', 'Boyer', 'Garnier', 'Chevalier', 'Legrand', 'Gauthier', 'Perrin', 'Morin', 'Roussel', 'Masson',
    'Marchand', 'Duval', 'Dumont', 'Lemaire', 'Meunier', 'Brun', 'Blanchard', 'Joly', 'Rivière', 'Brunet',
    'Gaillard', 'Barbier', 'Arnaud', 'Roche', 'Renard', 'Leroux', 'Caron', 'Picard', 'Tessier', 'Lacroix',
  ],
};

const GERMAN: Pool = {
  first: [
    'Lukas', 'Jonas', 'Leon', 'Finn', 'Niklas', 'Tim', 'Jan', 'Felix', 'Maximilian', 'Moritz', 'Paul', 'Julian',
    'Florian', 'Tobias', 'Marvin', 'Dennis', 'Sebastian', 'Fabian', 'Jannik', 'Lennart',
  ],
  last: [
    'Bergmann', 'Engel', 'Fuchs', 'Graf', 'Hartmann', 'Krause', 'Lang', 'Lorenz', 'Möller', 'Pfeiffer', 'Richter',
    'Schäfer', 'Schulte', 'Seidel', 'Vogel', 'Winkler', 'Ziegler', 'Kessler', 'Brenner', 'Dietrich', 'Ebert',
    'Haas', 'Kühn', 'Lindner', 'Albrecht', 'Brückner', 'Hofstetter',
  ],
};

const DUTCH: Pool = {
  first: ['Daan', 'Sem', 'Thijs', 'Bram', 'Joris', 'Ruben', 'Stijn', 'Jesse', 'Lars', 'Wout', 'Milan', 'Teun', 'Jens', 'Sander', 'Arne', 'Senne', 'Wouter', 'Jelle'],
  last: [
    'de Vries', 'Bakker', 'Visser', 'Smit', 'Meijer', 'Mulder', 'de Groot', 'Bos', 'Hendriks', 'van Leeuwen',
    'Dekker', 'Brouwer', 'de Wit', 'Dijkstra', 'de Graaf', 'van der Meer', 'Kok', 'de Haan', 'Janssens', 'Maes',
    'Willems', 'Claes', 'Goossens', 'Wouters', 'De Smet', 'Peeters', 'Verhoeven', 'van Wijk',
  ],
};

const ITALIAN: Pool = {
  first: ['Alessandro', 'Andrea', 'Davide', 'Federico', 'Francesco', 'Gianluca', 'Lorenzo', 'Marco', 'Matteo', 'Nicolò', 'Riccardo', 'Simone', 'Stefano', 'Tommaso', 'Edoardo'],
  last: [
    'Russo', 'Ferrari', 'Esposito', 'Romano', 'Colombo', 'Ricci', 'Marino', 'Greco', 'Gallo', 'Conti', 'De Luca',
    'Giordano', 'Rizzo', 'Barbieri', 'Fontana', 'Santoro', 'Mariani', 'Caruso', 'Galli', 'Martini', 'Leone',
  ],
};

const DANISH: Pool = {
  first: ['Mads', 'Rasmus', 'Mikkel', 'Emil', 'Anton', 'Frederik', 'Mathias', 'Jeppe', 'Magnus', 'Jesper', 'Asger'],
  last: ['Andersen', 'Lund', 'Madsen', 'Holm', 'Thomsen', 'Mortensen', 'Dahl', 'Kristiansen', 'Bech', 'Østergaard', 'Lauridsen'],
};
const SWEDISH: Pool = {
  first: ['Viktor', 'Elias', 'Isak', 'Hampus', 'Gustav', 'Albin', 'Linus', 'Filip', 'Oskar', 'Ludvig'],
  last: ['Lindberg', 'Bergström', 'Sundqvist', 'Nyström', 'Holmgren', 'Ekdahl', 'Wikström', 'Sjöberg', 'Engqvist', 'Hedlund'],
};
const NORWEGIAN: Pool = {
  first: ['Sindre', 'Henrik', 'Sander', 'Eirik', 'Jonas', 'Vegard', 'Håkon', 'Torbjørn', 'Kristian', 'Aksel'],
  last: ['Haugen', 'Solberg', 'Bakke', 'Strand', 'Berntsen', 'Myhre', 'Eide', 'Rønning', 'Lunde', 'Fjeld'],
};
const POLISH: Pool = {
  first: ['Jakub', 'Kacper', 'Mateusz', 'Bartosz', 'Kamil', 'Szymon', 'Damian', 'Michał', 'Patryk', 'Wojciech'],
  last: ['Kowalczyk', 'Wójcik', 'Kamiński', 'Szymański', 'Woźniak', 'Dąbrowski', 'Kozłowski', 'Jankowski', 'Mazur', 'Krawczyk', 'Pawlak', 'Sobczak'],
};
const BALKAN: Pool = {
  first: ['Ivan', 'Marko', 'Josip', 'Mateo', 'Ante', 'Domagoj', 'Nikola', 'Stefan', 'Filip', 'Dušan', 'Lazar', 'Mihajlo', 'Toni', 'Petar'],
  last: ['Horvat', 'Kovačević', 'Babić', 'Marić', 'Knežević', 'Vuković', 'Petrović', 'Jovanović', 'Pavlović', 'Stojanović', 'Ilić', 'Marković', 'Tomić', 'Perić', 'Bašić'],
};
const NIGERIAN: Pool = {
  first: ['Chidi', 'Emeka', 'Tunde', 'Femi', 'Chinedu', 'Obinna', 'Ifeanyi', 'Uche', 'Segun', 'Ademola', 'Babajide', 'Tobi', 'Kingsley', 'Godwin'],
  last: ['Okafor', 'Adeyemi', 'Nwosu', 'Eze', 'Okonkwo', 'Balogun', 'Adebayo', 'Olawale', 'Chukwu', 'Ogunleye', 'Afolabi', 'Ibekwe', 'Onuoha', 'Nnadi'],
};
const GHANAIAN: Pool = {
  first: ['Kwame', 'Kofi', 'Kojo', 'Yaw', 'Kwabena', 'Kwesi', 'Ebo', 'Nana', 'Fiifi', 'Elvis', 'Prince'],
  last: ['Mensah', 'Asante', 'Owusu', 'Agyeman', 'Ofori', 'Darko', 'Amoah', 'Osei', 'Acheampong', 'Frimpong', 'Annan', 'Badu', 'Quaye'],
};
const WEST_AFRICAN_FR: Pool = {
  first: ['Cheikh', 'Ibrahima', 'Mamadou', 'Abdoulaye', 'Ousmane', 'Pape', 'Lamine', 'Serge', 'Wilfried', 'Souleymane', 'Seydou', 'Aliou', 'Habib', 'Moussa'],
  last: ['Diop', 'Ndiaye', 'Sow', 'Fall', 'Diallo', 'Faye', 'Kouassi', 'Bamba', 'Coulibaly', 'Kouamé', 'Sangaré', 'Diatta', 'Mbaye', 'Gbamin', 'Seck', 'Tiéné'],
};
const MAGHREBI: Pool = {
  first: ['Youssef', 'Hamza', 'Ilyas', 'Bilal', 'Mehdi', 'Zakaria', 'Anass', 'Soufiane', 'Ayoub', 'Nabil', 'Karim', 'Amine', 'Rachid', 'Walid'],
  last: ['El Amrani', 'Benali', 'Bennani', 'Chakir', 'El Idrissi', 'Haddadi', 'Lahlou', 'Mansouri', 'Ouazzani', 'Tazi', 'Berrada', 'El Fassi', 'Bouzid', 'Saidi'],
};
const JAPANESE: Pool = {
  first: ['Haruto', 'Ren', 'Sota', 'Yuto', 'Kaito', 'Riku', 'Kenta', 'Shota', 'Yuki', 'Ryo', 'Kazuki', 'Hayato'],
  last: ['Sato', 'Suzuki', 'Takahashi', 'Tanaka', 'Watanabe', 'Yamamoto', 'Nakamura', 'Kobayashi', 'Kato', 'Yamada', 'Sasaki', 'Inoue', 'Kimura', 'Hayashi', 'Shimizu', 'Ikeda'],
};
const KOREAN: Pool = {
  first: ['Min-jun', 'Seo-jun', 'Do-yun', 'Ji-ho', 'Jun-seo', 'Hyun-woo', 'Ji-hoon', 'Sung-min', 'Tae-yang', 'Dong-hyun'],
  last: ['Kim', 'Lee', 'Park', 'Choi', 'Jung', 'Kang', 'Cho', 'Yoon', 'Jang', 'Lim', 'Han', 'Oh'],
};

export type Country = {
  code: string; // ISO 3166-1 alpha-2
  en: string;
  es: string;
  adj_en: string;
  adj_es: string; // masculine singular
  pool: Pool;
  double_surname?: number; // probability of a Spanish-style double surname
};

export const COUNTRIES: Record<string, Country> = {
  GB: { code: 'GB', en: 'England', es: 'Inglaterra', adj_en: 'English', adj_es: 'inglés', pool: ENGLISH },
  IE: { code: 'IE', en: 'Ireland', es: 'Irlanda', adj_en: 'Irish', adj_es: 'irlandés', pool: IRISH },
  US: { code: 'US', en: 'the United States', es: 'Estados Unidos', adj_en: 'American', adj_es: 'estadounidense', pool: AMERICAN },
  ES: { code: 'ES', en: 'Spain', es: 'España', adj_en: 'Spanish', adj_es: 'español', pool: SPANISH, double_surname: 0.35 },
  AR: { code: 'AR', en: 'Argentina', es: 'Argentina', adj_en: 'Argentine', adj_es: 'argentino', pool: RIOPLATENSE },
  UY: { code: 'UY', en: 'Uruguay', es: 'Uruguay', adj_en: 'Uruguayan', adj_es: 'uruguayo', pool: RIOPLATENSE },
  CO: { code: 'CO', en: 'Colombia', es: 'Colombia', adj_en: 'Colombian', adj_es: 'colombiano', pool: ANDEAN_MEX },
  MX: { code: 'MX', en: 'Mexico', es: 'México', adj_en: 'Mexican', adj_es: 'mexicano', pool: ANDEAN_MEX },
  BR: { code: 'BR', en: 'Brazil', es: 'Brasil', adj_en: 'Brazilian', adj_es: 'brasileño', pool: LUSOPHONE },
  PT: { code: 'PT', en: 'Portugal', es: 'Portugal', adj_en: 'Portuguese', adj_es: 'portugués', pool: LUSOPHONE },
  FR: { code: 'FR', en: 'France', es: 'Francia', adj_en: 'French', adj_es: 'francés', pool: FRENCH },
  DE: { code: 'DE', en: 'Germany', es: 'Alemania', adj_en: 'German', adj_es: 'alemán', pool: GERMAN },
  NL: { code: 'NL', en: 'the Netherlands', es: 'los Países Bajos', adj_en: 'Dutch', adj_es: 'neerlandés', pool: DUTCH },
  BE: { code: 'BE', en: 'Belgium', es: 'Bélgica', adj_en: 'Belgian', adj_es: 'belga', pool: DUTCH },
  IT: { code: 'IT', en: 'Italy', es: 'Italia', adj_en: 'Italian', adj_es: 'italiano', pool: ITALIAN },
  DK: { code: 'DK', en: 'Denmark', es: 'Dinamarca', adj_en: 'Danish', adj_es: 'danés', pool: DANISH },
  SE: { code: 'SE', en: 'Sweden', es: 'Suecia', adj_en: 'Swedish', adj_es: 'sueco', pool: SWEDISH },
  NO: { code: 'NO', en: 'Norway', es: 'Noruega', adj_en: 'Norwegian', adj_es: 'noruego', pool: NORWEGIAN },
  PL: { code: 'PL', en: 'Poland', es: 'Polonia', adj_en: 'Polish', adj_es: 'polaco', pool: POLISH },
  HR: { code: 'HR', en: 'Croatia', es: 'Croacia', adj_en: 'Croatian', adj_es: 'croata', pool: BALKAN },
  RS: { code: 'RS', en: 'Serbia', es: 'Serbia', adj_en: 'Serbian', adj_es: 'serbio', pool: BALKAN },
  NG: { code: 'NG', en: 'Nigeria', es: 'Nigeria', adj_en: 'Nigerian', adj_es: 'nigeriano', pool: NIGERIAN },
  GH: { code: 'GH', en: 'Ghana', es: 'Ghana', adj_en: 'Ghanaian', adj_es: 'ghanés', pool: GHANAIAN },
  SN: { code: 'SN', en: 'Senegal', es: 'Senegal', adj_en: 'Senegalese', adj_es: 'senegalés', pool: WEST_AFRICAN_FR },
  CI: { code: 'CI', en: 'Ivory Coast', es: 'Costa de Marfil', adj_en: 'Ivorian', adj_es: 'marfileño', pool: WEST_AFRICAN_FR },
  MA: { code: 'MA', en: 'Morocco', es: 'Marruecos', adj_en: 'Moroccan', adj_es: 'marroquí', pool: MAGHREBI },
  JP: { code: 'JP', en: 'Japan', es: 'Japón', adj_en: 'Japanese', adj_es: 'japonés', pool: JAPANESE },
  KR: { code: 'KR', en: 'South Korea', es: 'Corea del Sur', adj_en: 'South Korean', adj_es: 'surcoreano', pool: KOREAN },
};

/** Nationality mix per league (weights, not percentages). */
export const NATIONALITY_MIX: Record<string, readonly (readonly [string, number])[]> = {
  'premier-league': [
    ['GB', 34], ['IE', 3], ['FR', 7], ['ES', 5], ['PT', 5], ['BR', 6], ['AR', 3], ['NL', 5], ['BE', 4], ['DE', 4],
    ['NG', 3], ['GH', 3], ['SN', 3], ['CI', 2], ['DK', 3], ['SE', 2], ['NO', 2], ['US', 2], ['JP', 2], ['KR', 1],
    ['CO', 1], ['UY', 1], ['PL', 1], ['HR', 1], ['MA', 1], ['IT', 1],
  ],
  'primera-division': [
    ['ES', 56], ['AR', 6], ['BR', 4], ['FR', 6], ['PT', 4], ['UY', 3], ['CO', 3], ['MX', 2], ['MA', 3], ['DE', 1],
    ['NL', 2], ['IT', 2], ['SN', 2], ['NG', 1], ['GB', 1], ['JP', 1], ['HR', 1], ['BE', 1], ['RS', 1], ['GH', 1],
  ],
};

/** Extra first names used only for app users (managers), so the user list is not all men. */
export const MANAGER_FIRST: Record<'en' | 'es', readonly string[]> = {
  en: ['Emma', 'Sophie', 'Chloe', 'Hannah', 'Megan', 'Grace', 'Priya', 'Aisha', 'Jordan', 'Sam', 'Alex', 'Robin', 'Callum', 'Rhys', 'Imogen', 'Zoe'],
  es: ['Lucía', 'María', 'Carmen', 'Laura', 'Paula', 'Sara', 'Marta', 'Nerea', 'Ainhoa', 'Andrea', 'Iker', 'Jaime', 'Álex', 'Noelia', 'Iratxe', 'Rocío'],
};
export const MANAGER_LAST: Record<'en' | 'es', readonly string[]> = {
  en: ENGLISH.last,
  es: SPANISH_LAST,
};
