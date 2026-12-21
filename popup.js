const [h, p, b] = ['h', 'p', 'b'].map((id) => document.getElementById(id));
let sure = false;

async function draw() {
  const { on = false, startedAt = 0 } = await chrome.storage.local.get(['on', 'startedAt']);
  const end = startedAt + WO_DAYS * 864e5;
  const active = on && Date.now() < end;
  if (active) {
    const day = Math.floor((Date.now() - startedAt) / 864e5) + 1;
    h.textContent = `Day ${day} of ${WO_DAYS}`;
    p.textContent = `Write-only until ${new Date(end).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}.`;
    b.textContent = sure ? 'Yes, bring the timeline back' : 'End early';
  } else {
    h.textContent = 'Write-only is off';
    p.textContent = 'Your drafts are kept.';
    b.textContent = `Start ${WO_DAYS} days`;
  }
  b.className = active ? 'quiet' : '';
  b.onclick = async () => {
    if (active && !sure) { sure = true; return draw(); }
    sure = false;
    await chrome.storage.local.set(active ? { on: false } : { on: true, startedAt: Date.now() });
    draw();
  };
}
draw();
