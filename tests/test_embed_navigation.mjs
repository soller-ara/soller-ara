import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const source = await fs.readFile('app.js', 'utf8');
const nodes = new Map();
function node(id) {
  if (!nodes.has(id)) nodes.set(id, {
    innerHTML: '', value: '', textContent: '', dataset: {},
    addEventListener() {}, querySelectorAll() { return []; },
  });
  return nodes.get(id);
}
const context = vm.createContext({
  URL, Intl, Date, console,
  localStorage: { getItem() { return 'ca'; } },
  document: { getElementById: node, querySelectorAll() { return []; }, querySelector() { return null; } },
  window: {}, navigator: {},
});
vm.runInContext(source.slice(0, source.lastIndexOf('sourceSelect.addEventListener')), context);
const run = code => vm.runInContext(code, context);

const base = { id: 'post', title: 'Titular', source: 'Font local', category: 'news',
  published_at: new Date().toISOString(), source_type: 'social' };
for (const [platform, url, expected] of [
  ['facebook', 'https://www.facebook.com/test/posts/123', 'plugins/post.php'],
  ['instagram', 'https://www.instagram.com/p/ABC123/', 'instagram-media'],
  ['x', 'https://x.com/test/status/123', 'twitter-tweet'],
  ['youtube', 'https://www.youtube.com/watch?v=abcdefghijk', 'youtube-nocookie.com'],
  ['tiktok', 'https://www.tiktok.com/@test/video/12345', 'tiktok.com/player'],
  ['vimeo', 'https://vimeo.com/12345', 'player.vimeo.com'],
]) {
  context.post = { ...base, platform, url };
  const markup = run('renderPostCard(post)');
  assert.doesNotMatch(markup, /data-embed-toggle|embed-scroll-guard/, platform);
  if (['facebook', 'youtube', 'tiktok', 'vimeo'].includes(platform)) {
    assert.match(markup, /<iframe[^>]+scrolling="no"/, platform);
  }
  assert.ok(markup.includes(expected), platform);
}
context.post = { ...base, source_type: 'institution', url: 'https://publisher.test/article/',
  embed_type: 'official_oembed', embed_url: 'https://publisher.test/article/embed/' };
const officialPreview = run('renderPostCard(post)');
assert.match(officialPreview, /<iframe[^>]+scrolling="no"/);
assert.match(officialPreview, /class="origin-link" href="https:\/\/publisher\.test\/article\/"/);
assert.doesNotMatch(officialPreview, /data-embed-toggle|embed-scroll-guard/);

context.post = { ...base, platform: 'instagram', url: 'https://www.instagram.com/reel/ABC123/',
  watch_instagram: true, summary: 'La publicación menciona: Agenda & <Fira>.' };
const watchedEmbed = run('renderPostCard(post)');
context.post.source = "Ajuntament de Sóller Instagram";
context.post.title = "Publicación de " + context.post.source;
for (const [lang, prefix] of Object.entries({ ca: "Publicació de l’", es: "Publicación de ", en: "Post by ",
  de: "Beitrag von ", fr: "Publication d’" })) {
  context.lang = lang;
  assert.ok(run('currentLanguage=lang;renderPostCard(post)').includes('<h3>' + prefix + context.post.source + '</h3>'));
}
context.post.title = "Titular original";
assert.equal(run('currentLanguage="ca";displayPostTitle(post)'), 'Titular original');
assert.match(watchedEmbed, /data-instagram-caption/);
assert.doesNotMatch(watchedEmbed, /data-instgrm-captioned/);
assert.match(run('renderPlatformEmbed(post, {captioned: true})'), /data-instgrm-captioned/);
assert.match(watchedEmbed, /class="origin-link" href="https:\/\/www\.instagram\.com\/reel\/ABC123\//);
assert.doesNotMatch(watchedEmbed, /La publicación menciona|instagram-summary/);
context.post.instagram_caption = 'Agenda & <Fira>.';
const withCaption = run('renderPostCard(post)');
delete context.post.instagram_caption;
const excerptIndex = withCaption.indexOf('class="instagram-summary"');
const instagramMediaIndex = watchedEmbed.indexOf('class="social-embed social-embed-instagram"');
assert.ok(excerptIndex > instagramMediaIndex, 'Instagram excerpt appears after the photo or video');
assert.match(withCaption, /Agenda &amp; &lt;Fira&gt;\./);
assert.ok(withCaption.indexOf('data-instagram-caption') > excerptIndex, 'Full-caption button follows the excerpt');
context.post.watch_instagram = false;
assert.doesNotMatch(run('renderPostCard(post)'), /data-instagram-caption/);
assert.match(run('renderPostCard(post)'), /La publicación menciona/);

context.post = { ...base, source_type: 'own', url: 'https://example.test/own',
  original_url: 'https://www.youtube.com/watch?v=abcdefghijk' };
const manualEmbed = run('renderPostCard(post)');
assert.match(manualEmbed, /<iframe[^>]+scrolling="no"/);
assert.doesNotMatch(manualEmbed, /data-embed-toggle|embed-scroll-guard/);
assert.doesNotMatch(manualEmbed, /data-instagram-caption/);

context.post = { ...base, source_type: 'own', content_type: 'social_link',
  url: 'https://example.test/own', original_url: 'https://www.instagram.com/p/ABC123/' };
const manualInstagram = run('renderPostCard(post)');
assert.match(manualInstagram, /class="muted-button caption-button"/);
assert.match(manualInstagram, /data-instagram-caption="https:\/\/www\.instagram\.com\/p\/ABC123\/"/);
assert.match(manualInstagram, /Llegir el text d’Instagram/);
context.post.content_type = 'event_poster';
assert.doesNotMatch(run('renderPostCard(post)'), /data-instagram-caption/);

context.post = { ...base, source_type: 'own', url: 'https://example.test/own',
  media_type: 'image', media_url: 'https://example.test/authorized.jpg' };
assert.match(run('renderPostCard(post)'), /<img src="https:\/\/example\.test\/authorized\.jpg"/);
console.log('PASS: direct embeds, non-scrolling frames, original link and native images.');

for (const [lang, pharmacy, map, share] of [
  ['de', 'Apotheke im Bereitschaftsdienst', 'Mobilitätskarte', 'Teilen'],
  ['fr', 'Pharmacie de garde', 'Carte de mobilité', 'Partager'],
]) {
  const dictionary = run('translations')[lang];
  assert.equal(dictionary['quick.pharmacy.title'], pharmacy);
  assert.equal(dictionary['quick.mobility'], map);
  assert.equal(dictionary['card.share'], share);
  for (const key of Object.keys(run('translations.en'))) assert.ok(dictionary[key], key);
}
context.window.location = { href: 'https://example.test/?source=name%3Atren+de+soller&q=tren' };
context.window.history = { replaceState(_, __, href) { context.window.location.href = href; } };
run('currentSource = sourceFilterKey("Tren de Sóller"); currentSearch = "tren"; populateSourceSelect({ loading: true })');
assert.equal(new URL(context.window.location.href).searchParams.get('source'), 'name:tren de soller');
run('configuredSources = [{id:"tren",name:"Tren de Sóller"}]; populateSourceSelect()');
assert.equal(node('sourceSelect').value, 'name:tren de soller');
run('currentSource = "missing"; populateSourceSelect()');
assert.equal(run('currentSource'), 'all');
