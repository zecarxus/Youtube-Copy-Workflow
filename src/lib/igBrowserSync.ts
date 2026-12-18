export interface RawSyncedReel {
  id: string;
  username: string;
  mediaUrl: string;
  thumbnailUrl?: string;
  caption?: string;
  timestamp?: string;
  permalink?: string;
  mediaProductType?: string;
}

export function buildInstagramTabSyncScript(
  appOrigin: string,
  syncKey: string,
  usernames: string[],
  useSameTab = false,
): string {
  const cleanUsers = usernames
    .map((u) => u.replace(/^@+/, '').trim())
    .filter((u) => /^[a-zA-Z0-9._]{1,64}$/.test(u));

  // Executed by the user inside their logged-in instagram.com tab.
  // Sends only public reel metadata + CDN URLs back to ChronicleVault — never passwords or cookies.
  const fnBody = `
void((async function(){
  var box = document.createElement('div');
  box.style.cssText = 'position:fixed;top:16px;left:16px;right:16px;margin:0 auto;z-index:2147483647;background:#111827;color:#f8fafc;border:1px solid #334155;border-radius:12px;padding:12px 16px;font:500 13px/1.4 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.55);max-width:380px;';
  document.body.appendChild(box);
  if (!location.hostname.endsWith('instagram.com')) {
    box.textContent = 'Open instagram.com first, then run IG Sync.';
    setTimeout(function(){ box.remove(); }, 4500);
    return;
  }
  var users = ${JSON.stringify(cleanUsers)};
  var syncKey = ${JSON.stringify(syncKey)};
  var targetUrl = ${JSON.stringify(`${appOrigin}/api/instagram/browser-sync`)};
  var formTarget = ${JSON.stringify(useSameTab ? '_self' : '_blank')};
  var csrfMatch = document.cookie.match(/csrftoken=([^;]+)/);
  var csrf = csrfMatch ? decodeURIComponent(csrfMatch[1]) : '';
  box.textContent = 'ChronicleVault: Starting Instagram sync...';
  var all = [];
  var seen = {};
  function addReel(item) {
    var k = item.username + ':' + item.id;
    if (!item.id || !item.mediaUrl || seen[k]) return;
    seen[k] = true;
    all.push(item);
  }
  try {
    for (var i = 0; i < users.length; i++) {
      var u = users[i];
      box.textContent = 'Scanning @' + u + ' (' + (i + 1) + '/' + users.length + ')...';
      var r = await fetch('/api/v1/users/web_profile_info/?username=' + encodeURIComponent(u), {
        credentials: 'include',
        headers: { 'x-ig-app-id': '936619743392459', 'x-csrftoken': csrf, 'x-requested-with': 'XMLHttpRequest' }
      });
      if (!r.ok) continue;
      var j = await r.json();
      var user = j && j.data && j.data.user;
      if (!user) continue;
      var edges = (user.edge_owner_to_timeline_media && user.edge_owner_to_timeline_media.edges) || [];
      for (var e = 0; e < edges.length; e++) {
        var n = edges[e] && edges[e].node;
        if (!n || !n.is_video || !n.video_url) continue;
        var capEdge = n.edge_media_to_caption && n.edge_media_to_caption.edges && n.edge_media_to_caption.edges[0];
        addReel({
          id: String(n.id || n.shortcode || ''),
          username: u,
          mediaUrl: n.video_url,
          thumbnailUrl: n.thumbnail_src || n.display_url || '',
          caption: (capEdge && capEdge.node && capEdge.node.text) || '',
          timestamp: n.taken_at_timestamp ? new Date(n.taken_at_timestamp * 1000).toISOString() : '',
          permalink: n.shortcode ? 'https://www.instagram.com/reel/' + n.shortcode + '/' : '',
          mediaProductType: 'REELS'
        });
      }
      if (user.id) {
        var maxId = '';
        for (var p = 0; p < 10; p++) {
          box.textContent = 'Scanning @' + u + ' reels page ' + (p + 1) + ' (' + all.length + ' found)...';
          var body = 'target_user_id=' + encodeURIComponent(user.id) + '&page_size=50&include_feed_video=true' + (maxId ? '&max_id=' + encodeURIComponent(maxId) : '');
          var cr = await fetch('/api/v1/clips/user/', {
            method: 'POST',
            credentials: 'include',
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              'x-ig-app-id': '936619743392459',
              'x-csrftoken': csrf,
              'x-requested-with': 'XMLHttpRequest'
            },
            body: body
          });
          if (!cr.ok) break;
          var cj = await cr.json();
          var items = (cj && cj.items) || [];
          for (var x = 0; x < items.length; x++) {
            var m = items[x] && items[x].media;
            var vUrl = m && m.video_versions && m.video_versions[0] && m.video_versions[0].url;
            if (!m || !vUrl) continue;
            var thumbUrl = (m.image_versions2 && m.image_versions2.candidates && m.image_versions2.candidates[0] && m.image_versions2.candidates[0].url) || '';
            addReel({
              id: String(m.pk || m.id || ''),
              username: u,
              mediaUrl: vUrl,
              thumbnailUrl: thumbUrl,
              caption: (m.caption && m.caption.text) || '',
              timestamp: m.taken_at ? new Date(m.taken_at * 1000).toISOString() : '',
              permalink: m.code ? 'https://www.instagram.com/reel/' + m.code + '/' : '',
              mediaProductType: 'REELS'
            });
          }
          var pi = cj && cj.paging_info;
          if (!pi || !pi.more_available || !pi.max_id) break;
          maxId = String(pi.max_id);
        }
      }
    }
    var payloadStr = JSON.stringify({ videos: all });
    try { await navigator.clipboard.writeText(payloadStr); } catch (_) {}
    box.textContent = 'Synced ' + all.length + ' reels! Sending to ChronicleVault...';
    var f = document.createElement('form');
    f.method = 'POST';
    f.action = targetUrl;
    f.target = formTarget;
    f.style.display = 'none';
    var kIn = document.createElement('input');
    kIn.name = 'syncKey';
    kIn.value = syncKey;
    var pIn = document.createElement('input');
    pIn.name = 'payload';
    pIn.value = payloadStr;
    f.appendChild(kIn);
    f.appendChild(pIn);
    document.body.appendChild(f);
    f.submit();
    setTimeout(function(){ box.remove(); }, 5000);
  } catch (err) {
    box.textContent = 'Sync error: ' + (err && err.message ? err.message : err);
    setTimeout(function(){ box.remove(); }, 6000);
  }
})());`.trim();

  return fnBody;
}

export function buildBookmarkletHref(consoleScript: string): string {
  const singleLine = consoleScript.replace(/\n\s*/g, ' ');
  return `javascript:${encodeURIComponent(singleLine)}`;
}
