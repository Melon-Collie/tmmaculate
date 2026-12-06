// Players whose data source has their position wrong, and what we say
// instead. Every installation ships with this list and every league starts
// from it; a league's commissioner can still change a player for that league.
//
// To change it, edit the list and open a pull request. A server picks the
// change up when it starts the version that has it.
//
// - The name is the player's as the data source spells it. Capitals, accents
//   and punctuation do not matter ("PJ Washington" finds "P.J. Washington").
//   Two players of the same name would both be changed.
// - The label is one position (G, F, C) or two with a hyphen, the one he plays
//   more first. Guard kinds are not told apart: there is no PG or SG.
// - A player who is not listed keeps what the data source says.
//
// What belongs here is a label that is plainly wrong (a center called a
// forward) or too narrow (a wing called only a forward). A player both
// readings fit does not need a line.

export const POSITION_CORRECTIONS: Readonly<Record<string, string>> = {
  // Centers the data source calls forwards (or, once, a guard).
  "Adem Bona": "C",
  "Carson Cooper": "C",
  "Charles Bassey": "C",
  "Daniel Gafford": "C",
  "Domantas Sabonis": "C",
  "Isaiah Jackson": "C",
  "Jericho Sims": "C",
  "Joan Beringer": "C",
  "Kevon Looney": "C",
  "Moussa Diabate": "C",
  "Oso Ighodaro": "C",
  "Tolu Smith": "C",
  "Wendell Carter Jr.": "C",

  // Bigs who play both forward and center.
  "Aaron Gordon": "F-C",
  "Bobby Portis": "F-C",
  "DaRon Holmes II": "F-C",
  "Dominick Barlow": "F-C",
  "Draymond Green": "F-C",
  "Drew Timme": "F-C",
  "Giannis Antetokounmpo": "F-C",
  "Isaac Jones": "F-C",
  "Jabari Smith Jr.": "F-C",
  "Jaylin Williams": "F-C",
  "Johni Broome": "F-C",
  "Jonathan Isaac": "F-C",
  "Jonathan Mogbo": "F-C",
  "Julian Reese": "F-C",
  "Larry Nance Jr.": "F-C",
  "Marvin Bagley III": "F-C",
  "Micah Potter": "F-C",
  "Mouhamed Gueye": "F-C",
  "Noah Clowney": "F-C",
  "Norchad Omier": "F-C",
  "P.J. Washington": "F-C",
  "Paul Reed": "F-C",
  "Precious Achiuwa": "F-C",
  "Sandro Mamukelashvili": "F-C",
  "Santi Aldama": "F-C",
  "Trayce Jackson-Davis": "F-C",
  "Trey Lyles": "F-C",
  "Tristan Vukcevic": "F-C",

  // The same, going by where they played in college: first-year players
  // nobody has watched much in the NBA yet. Look at these again.
  "Chris Cenac Jr.": "F-C",
  "Graham Ike": "F-C",
  "Hannes Steinbach": "F-C",
  "Izaiyah Nelson": "F-C",
  "Jayden Quaintance": "F-C",
  "Maliq Brown": "F-C",
  "Morez Johnson": "F-C",
  "Tobe Awaka": "F-C",
  "Zuby Ejiofor": "F-C",

  // Called centers by one source and forwards by another: both.
  "Felix Okpara": "C-F",
  "Kyle Filipowski": "C-F",
  "Rafael Castro": "C-F",

  // Centers who play a good deal at forward, beside another big.
  "Derik Queen": "C-F",
  "Karl-Anthony Towns": "C-F",
  "Kel'el Ware": "C-F",
  "Moritz Wagner": "C-F",
  "PJ Hall": "C-F",

  // Wings the data source calls only forwards.
  "Brandon Miller": "F-G",
  "Brooks Barnhizer": "F-G",
  "Caleb Martin": "F-G",
  "Cam Whitmore": "F-G",
  "Cody Williams": "F-G",
  "Corey Kispert": "F-G",
  "Dailyn Swain": "F-G",
  "Dalton Knecht": "F-G",
  "David Jones": "F-G",
  "Drake Powell": "F-G",
  "Duncan Robinson": "F-G",
  "Isaiah Evans": "F-G",
  "Jamir Watkins": "F-G",
  "Jaylen Wells": "F-G",
  "Jayson Kent": "F-G",
  "Julian Champagnie": "F-G",
  "Justin Edwards": "F-G",
  "Keldon Johnson": "F-G",
  "Kelly Oubre Jr.": "F-G",
  "KyShawn George": "F-G",
  "Leaky Black": "F-G",
  "Liam McNeeley": "F-G",
  "Mario Hezonja": "F-G",
  "Mikal Bridges": "F-G",
  "Pacome Dadiet": "F-G",
  "Ron Harper Jr.": "F-G",
  "Tarik Biberovic": "F-G",
  "Will Riley": "F-G",
  "Zaccharie Risacher": "F-G",

  // Wings the data source calls only guards.
  "Aaron Wiggins": "G-F",
  "Adou Thiero": "G-F",
  "Alpha Diallo": "G-F",
  "Anthony Edwards": "G-F",
  "Baylor Scheierman": "G-F",
  "Ben Sheppard": "G-F",
  "Bilal Coulibaly": "G-F",
  "Bogdan Bogdanovic": "G-F",
  "Bryce McGowens": "G-F",
  "Buddy Hield": "G-F",
  "Caris LeVert": "G-F",
  "Cedric Coward": "G-F",
  "Christian Braun": "G-F",
  "Desmond Bane": "G-F",
  "Gradey Dick": "G-F",
  "Hugo González": "G-F",
  "Jaime Jaquez Jr.": "G-F",
  "Jaylen Brown": "G-F",
  "Jaylen Clark": "G-F",
  "Jett Howard": "G-F",
  "John Tonje": "G-F",
  "Josh Green": "G-F",
  "Josh Hart": "G-F",
  "Josh Okogie": "G-F",
  "Julian Strawther": "G-F",
  "Kentavious Caldwell-Pope": "G-F",
  "Kevin Huerter": "G-F",
  "Kevin McCullar Jr.": "G-F",
  "Klay Thompson": "G-F",
  "Kobe Sanders": "G-F",
  "Luguentz Dort": "G-F",
  "Max Christie": "G-F",
  "Max Strus": "G-F",
  "Michael Ajayi": "G-F",
  "Moses Moody": "G-F",
  "Nique Clifford": "G-F",
  "Pelle Larsson": "G-F",
  "Sergio De Larrea": "G-F",
  "Shaedon Sharpe": "G-F",
  "Sion James": "G-F",
  "Svi Mykhailiuk": "G-F",
  "Terance Mann": "G-F",
  "Tim Hardaway Jr.": "G-F",
  "Vit Krejci": "G-F",

  // Forwards the data source calls guards.
  "DeMar DeRozan": "F-G",
  "Johnny Furphy": "F-G",
  "Jordan Miller": "F-G",
  "Jordan Walsh": "F-G",
  "Peyton Watson": "F-G",
  "Sidy Cissoko": "F-G",
};
