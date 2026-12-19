// Demo library built from free, openly licensed sample streams, with a generated guide.
const B = 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/';
const HLS = {
  mux: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
  bip: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
  tos: 'https://test-streams.mux.dev/tos_ismc/main.m3u8',
};
const cat = (kind, id, name) => ({ key: `${kind}:${id}`, kind, id, name });

export function demoData() {
  const cats = [
    cat('live', 'news', 'News'), cat('live', 'sports', 'Sports'), cat('live', 'ent', 'Entertainment'),
    cat('movie', 'open', 'Open Movies'), cat('movie', 'sportsvod', 'Sports Replays'),
    cat('series', 'shorts', 'Shorts'),
  ];
  const ch = (id, num, name, catId, url, archive = false) => ({ id: 'l' + id, type: 'live', name, logo: '', cat: 'live:' + catId, num, epgId: id, url, archive, archiveDays: archive ? 2 : 0 });
  const live = [
    ch('demo.news', 101, 'Demo News', 'news', HLS.mux),
    ch('demo.sports1', 201, 'Demo Sports 1', 'sports', HLS.bip),
    ch('demo.sports2', 202, 'Demo Sports 2', 'sports', HLS.tos),
    ch('demo.ent', 301, 'Demo Cinema', 'ent', HLS.tos),
  ];
  const mv = (id, title, year, file, catId = 'open') => ({ id: 'm' + id, type: 'movie', name: `${title} (${year})`, title, year, logo: '', cat: 'movie:' + catId, url: B + file, added: year });
  const movies = [
    mv('bbb', 'Big Buck Bunny', 2008, 'BigBuckBunny.mp4'), mv('ed', 'Elephants Dream', 2006, 'ElephantsDream.mp4'),
    mv('sintel', 'Sintel', 2010, 'Sintel.mp4'), mv('tos', 'Tears of Steel', 2012, 'TearsOfSteel.mp4'),
    mv('sub', 'Subaru Outback On Street And Dirt', 2014, 'SubaruOutbackOnStreetAndDirt.mp4', 'sportsvod'),
    mv('bull', 'We Are Going On Bullrun', 2014, 'WeAreGoingOnBullrun.mp4', 'sportsvod'),
  ];
  const ep = (n, title, file) => ({ id: 'edemo' + n, type: 'episode', show: 'sdemo', season: 1, episode: n, title, logo: '', url: B + file });
  const shows = [{
    id: 'sdemo', type: 'show', name: 'Demo Shorts', title: 'Demo Shorts', year: 2014, logo: '', cat: 'series:shorts', added: 1,
    plot: 'Four short clips that show how series, seasons, episode progress and auto-play work.',
    episodes: [ep(1, 'Blazes', 'ForBiggerBlazes.mp4'), ep(2, 'Escapes', 'ForBiggerEscapes.mp4'), ep(3, 'Fun', 'ForBiggerFun.mp4'), ep(4, 'Joyrides', 'ForBiggerJoyrides.mp4')],
  }];
  return { cats, live, movies, shows, epgUrl: '' };
}

export function demoGuide() {
  const titles = {
    'demo.news': [['Morning Desk', 'Headlines and weather'], ['Market Watch', 'Stocks and business news'], ['World Report', 'International coverage'], ['City Hall Live', 'Local politics']],
    'demo.sports1': [['Matchday Live', 'Full coverage of tonight\'s fixtures'], ['Post-Game', 'Analysis and interviews'], ['Pre-Game Show', 'Build-up to the big game'], ['Highlights Hour', 'Every goal from the weekend']],
    'demo.sports2': [['Racing Weekend', 'Qualifying and race coverage'], ['Fight Night', 'Main card from the arena'], ['Golf Today', 'Final round coverage'], ['Tennis Live', 'Quarter-final day']],
    'demo.ent': [['Movie Night', 'An open movie premiere'], ['Studio Stories', 'Behind the scenes'], ['Shorts Hour', 'Short films back to back'], ['Late Show', 'Talk and music']],
  };
  const progs = {};
  const base = Math.floor(Date.now() / 1800e3) * 1800e3 - 24 * 3600e3;
  for (const [id, list] of Object.entries(titles)) {
    let s = base; progs[id] = [];
    for (let i = 0; s < Date.now() + 2 * 86400e3; i++) {
      const len = (i % 3 === 0 ? 30 : i % 3 === 1 ? 60 : 90) * 60e3;
      const [t, d] = list[i % list.length];
      progs[id].push({ s, e: s + len, t, st: `Episode ${120 + i}`, d: `${d}. Sample listing generated for the demo; with your provider this shows the real guide description.`, c: [id.includes('sports') ? 'Sports' : 'General'], i: '', ep: '', r: '', live: id.includes('sports') && i % 3 === 1 });
      s += len;
    }
  }
  return { channels: Object.fromEntries(Object.keys(titles).map((k) => [k, { names: [k], icon: '' }])), progs, at: Date.now() };
}
