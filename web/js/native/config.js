// Settings for the desktop and Android apps (the website keeps these in config.php instead).
export const TMDB_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiI5YTQ5NjNkMjQ1YjA0ZDBiMjY3NThkN2FiOWJmNTFiYiIsIm5iZiI6MTc5MTg2MzIwNy40ODEsInN1YiI6IjZhY2RhOWE3MWU1OTRkYTFkNmFhYjgzOCIsInNjb3BlcyI6WyJhcGlfcmVhZCJdLCJ2ZXJzaW9uIjoxfQ.QChSnZETc4dk8NJ6SZgnJkJPXma5TUqWVWJLKHp20SE';
export const GUIDE_SOURCES = [
  'https://epgshare01.online/epgshare01/epg_ripper_US2.xml.gz',
  'https://epgshare01.online/epgshare01/epg_ripper_US_LOCALS1.xml.gz',
  'https://epgshare01.online/epgshare01/epg_ripper_US_SPORTS1.xml.gz',
  'https://epgshare01.online/epgshare01/epg_ripper_CA2.xml.gz',
];
// Hours of listings kept before and after "now".
export const GUIDE_PAST_HOURS = 8;
export const GUIDE_FUTURE_HOURS = 54;
export const TMDB_BASE = 'https://api.themoviedb.org/3';
export const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports/';
// The public GitHub repo whose Releases hold the desktop and Android builds. The apps check its latest release for
// updates. Each release carries Marquee.apk and Marquee-Setup.exe under those fixed names, so
// https://github.com/<repo>/releases/latest/download/Marquee.apk always gets the newest build.
export const RELEASES_REPO = 'dershadar/marquee';
