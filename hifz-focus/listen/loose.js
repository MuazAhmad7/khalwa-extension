// Runs in the page's own world, on every site. A sound that a page plays without putting
// its player on the page (new Audio(...), as many Quran audio players do) can't be found by
// looking at the page. So when such a player starts, this tells captions.js, handing the
// player over as the event's related target. Nothing else about the page is changed.
(() => {
  const proto = HTMLMediaElement.prototype;
  const play = proto.play;
  if (typeof play !== "function") return;
  proto.play = function () {
    try {
      if (!this.isConnected) document.dispatchEvent(new MouseEvent("hf-loose-media", { relatedTarget: this }));
    } catch {}
    return play.apply(this, arguments);
  };
})();
