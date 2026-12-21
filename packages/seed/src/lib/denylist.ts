// Well-known real footballers (past and present). A generated FICTIONAL name
// that equals one of these (compared without accents/case) is rejected and
// re-rolled, so the seed never accidentally names a famous real player.
// Single-word entries cover players widely known by one name.

import { norm } from './text-utils.ts';

const FAMOUS = [
  // Current / recent stars
  'Lionel Messi', 'Cristiano Ronaldo', 'Kylian Mbappe', 'Erling Haaland', 'Mohamed Salah', 'Kevin De Bruyne',
  'Harry Kane', 'Jude Bellingham', 'Vinicius Junior', 'Rodrygo Goes', 'Bukayo Saka', 'Phil Foden', 'Declan Rice',
  'Martin Odegaard', 'Bruno Fernandes', 'Marcus Rashford', 'Jack Grealish', 'Raheem Sterling', 'Trent Alexander-Arnold',
  'Virgil van Dijk', 'Alisson Becker', 'Ederson Moraes', 'Ruben Dias', 'John Stones', 'Kyle Walker', 'Rodrigo Hernandez',
  'Bernardo Silva', 'Joao Cancelo', 'Joao Felix', 'Rafael Leao', 'Diogo Jota', 'Darwin Nunez', 'Luis Diaz',
  'Cody Gakpo', 'Alexis Mac Allister', 'Dominik Szoboszlai', 'Andrew Robertson', 'Son Heung-min', 'Heung-min Son',
  'James Maddison', 'Dejan Kulusevski', 'Cristian Romero', 'Micky van de Ven', 'Ollie Watkins', 'Emiliano Martinez',
  'Lautaro Martinez', 'Julian Alvarez', 'Enzo Fernandez', 'Moises Caicedo', 'Cole Palmer', 'Reece James',
  'Mason Mount', 'Kai Havertz', 'Gabriel Martinelli', 'Gabriel Jesus', 'William Saliba', 'Ben White', 'Aaron Ramsdale',
  'David Raya', 'Jordan Pickford', 'Dominic Calvert-Lewin', 'Alexander Isak', 'Bruno Guimaraes', 'Kieran Trippier',
  'Anthony Gordon', 'Jarrod Bowen', 'Lucas Paqueta', 'Eberechi Eze', 'Michael Olise', 'Ivan Toney', 'Bryan Mbeumo',
  'Pedri Gonzalez', 'Pablo Gavi', 'Lamine Yamal', 'Robert Lewandowski', 'Frenkie de Jong', 'Ronald Araujo',
  'Marc-Andre ter Stegen', 'Raphinha Dias', 'Ferran Torres', 'Ansu Fati', 'Jules Kounde', 'Antoine Griezmann',
  'Jan Oblak', 'Alvaro Morata', 'Koke Resurreccion', 'Marcos Llorente', 'Thibaut Courtois', 'Luka Modric',
  'Toni Kroos', 'Federico Valverde', 'Eduardo Camavinga', 'Aurelien Tchouameni', 'Dani Carvajal', 'David Alaba',
  'Antonio Rudiger', 'Eder Militao', 'Ferland Mendy', 'Brahim Diaz', 'Nico Williams', 'Inaki Williams', 'Oihan Sancet',
  'Mikel Oyarzabal', 'Martin Zubimendi', 'Takefusa Kubo', 'Alexander Sorloth', 'Gerard Moreno', 'Dani Parejo',
  'Isco Alarcon', 'Nabil Fekir', 'Jesus Navas', 'Sergio Ramos', 'Youssef En-Nesyri', 'Iago Aspas', 'Unai Simon',
  'Dani Olmo', 'Alvaro Carreras', 'Mikel Merino', 'Fabian Ruiz', 'Marc Cucurella', 'Pau Cubarsi', 'Alejandro Balde',
  'Nicolo Barella', 'Victor Osimhen', 'Khvicha Kvaratskhelia', 'Rafael Leao', 'Theo Hernandez', 'Mike Maignan',
  'Jamal Musiala', 'Florian Wirtz', 'Joshua Kimmich', 'Leroy Sane', 'Thomas Muller', 'Manuel Neuer', 'Serge Gnabry',
  'Achraf Hakimi', 'Ousmane Dembele', 'Marquinhos Correa', 'Gianluigi Donnarumma', 'Neymar Junior', 'Paulo Dybala',
  'Angel Di Maria', 'Romelu Lukaku', 'Eden Hazard', 'Christian Pulisic', 'Weston McKennie', 'Takumi Minamino',
  'Kaoru Mitoma', 'Wataru Endo', 'Mohammed Kudus', 'Thomas Partey', 'Sadio Mane', 'Kalidou Koulibaly', 'Edouard Mendy',
  'Idrissa Gueye', 'Ismaila Sarr', 'Nicolas Jackson', 'Victor Boniface', 'Ademola Lookman', 'Wilfred Ndidi',
  'Kelechi Iheanacho', 'Alex Iwobi', 'Yves Bissouma', 'Amadou Onana', 'Rasmus Hojlund', 'Christian Eriksen',
  'Pierre-Emile Hojbjerg', 'Kasper Schmeichel', 'Andreas Christensen', 'Martin Odegaard', 'Emil Forsberg',
  'Viktor Gyokeres', 'Dejan Lovren', 'Josko Gvardiol', 'Mateo Kovacic', 'Ivan Perisic', 'Dusan Vlahovic',
  'Aleksandar Mitrovic', 'Piotr Zielinski', 'Wojciech Szczesny', 'Granit Xhaka', 'Hakan Calhanoglu',
  // Legends
  'Pele', 'Diego Maradona', 'Johan Cruyff', 'Franz Beckenbauer', 'Zinedine Zidane', 'Ronaldo Nazario', 'Ronaldinho',
  'Kaka', 'Rivaldo', 'Romario', 'Thierry Henry', 'Dennis Bergkamp', 'Patrick Vieira', 'Robert Pires', 'Tony Adams',
  'Alan Shearer', 'Wayne Rooney', 'Steven Gerrard', 'Frank Lampard', 'David Beckham', 'Paul Scholes', 'Ryan Giggs',
  'Gary Neville', 'Rio Ferdinand', 'John Terry', 'Ashley Cole', 'Michael Owen', 'Jamie Carragher', 'Bobby Charlton',
  'Bobby Moore', 'Gary Lineker', 'Kenny Dalglish', 'Ian Rush', 'Eric Cantona', 'Peter Schmeichel', 'Roy Keane',
  'Didier Drogba', 'Petr Cech', 'Fernando Torres', 'Xabi Alonso', 'Xavi Hernandez', 'Andres Iniesta', 'Carles Puyol',
  'Gerard Pique', 'Sergio Busquets', 'Iker Casillas', 'Raul Gonzalez', 'David Villa', 'Fernando Hierro',
  'Emilio Butragueno', 'Michel Salgado', 'Alfredo Di Stefano', 'Ferenc Puskas', 'Luis Suarez', 'Samuel Etoo',
  'Andriy Shevchenko', 'Paolo Maldini', 'Franco Baresi', 'Andrea Pirlo', 'Francesco Totti', 'Alessandro Del Piero',
  'Gianluigi Buffon', 'Fabio Cannavaro', 'Roberto Baggio', 'Paolo Rossi', 'Marco van Basten', 'Ruud Gullit',
  'Frank Rijkaard', 'Arjen Robben', 'Robin van Persie', 'Wesley Sneijder', 'Ruud van Nistelrooy', 'Gerd Muller',
  'Lothar Matthaus', 'Jurgen Klinsmann', 'Michael Ballack', 'Miroslav Klose', 'Philipp Lahm', 'Bastian Schweinsteiger',
  'Oliver Kahn', 'Luis Figo', 'Eusebio da Silva', 'Rui Costa', 'Deco Souza', 'Cafu', 'Roberto Carlos', 'Dani Alves',
  'Marcelo Vieira', 'Thiago Silva', 'Gabriel Batistuta', 'Hernan Crespo', 'Javier Zanetti', 'Juan Roman Riquelme',
  'Carlos Tevez', 'Sergio Aguero', 'Javier Mascherano', 'Diego Forlan', 'Edinson Cavani', 'Enzo Francescoli',
  'Radamel Falcao', 'James Rodriguez', 'Carlos Valderrama', 'Hugo Sanchez', 'Rafael Marquez', 'Javier Hernandez',
  'George Weah', 'Jay-Jay Okocha', 'Nwankwo Kanu', 'Abedi Pele', 'Michael Essien', 'Yaya Toure', 'Kolo Toure',
  'Didier Deschamps', 'Laurent Blanc', 'Michel Platini', 'Just Fontaine', 'Karim Benzema', 'Franck Ribery',
  'Olivier Giroud', "N'Golo Kante", 'Paul Pogba', 'Hugo Lloris', 'Raphael Varane', 'Samuel Umtiti', 'Benjamin Pavard',
  'Zlatan Ibrahimovic', 'Henrik Larsson', 'Michael Laudrup', 'Brian Laudrup', 'Ole Gunnar Solskjaer', 'Davor Suker',
  'Zvonimir Boban', 'Dejan Stankovic', 'Nemanja Vidic', 'Hidetoshi Nakata', 'Shinji Kagawa', 'Park Ji-sung',
  'Ji-sung Park', 'Landon Donovan', 'Clint Dempsey', 'Tim Howard', 'Robbie Keane', 'Damien Duff', 'Shay Given',
  'Gareth Bale', 'Mesut Ozil', 'Santi Cazorla', 'David Silva', 'Juan Mata', 'Cesc Fabregas', 'Jordi Alba', 'Pedro Rodriguez',
  'Diego Costa', 'Jesus Gil', 'Joaquin Sanchez', 'Rafael Benitez', 'Pep Guardiola', 'Jose Mourinho', 'Carlo Ancelotti',
  'Jurgen Klopp', 'Mikel Arteta', 'Diego Simeone', 'Luis Enrique', 'Alex Ferguson', 'Arsene Wenger', 'Vicente del Bosque',
  // Players widely known by one name (for display_name checks)
  'Pedri', 'Gavi', 'Rodri', 'Isco', 'Xavi', 'Raul', 'Koke', 'Saul', 'Neymar', 'Marcelo', 'Casemiro', 'Fabinho',
  'Firmino', 'Richarlison', 'Raphinha', 'Antony', 'Jorginho', 'Hulk', 'Oscar', 'Willian', 'Deco', 'Nani', 'Joselu',
];

export const DENYLIST: ReadonlySet<string> = new Set(FAMOUS.map(norm));

export function isDenied(name: string): boolean {
  return DENYLIST.has(norm(name));
}

export const DENYLIST_SIZE = DENYLIST.size;
