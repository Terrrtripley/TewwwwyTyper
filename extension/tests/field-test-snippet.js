(async () => {
  try {
    const t0 = Date.now();

    const cal = await HTInput.calibrate({ force: true });
    const focused = HTInput.focusEditor();

    const text = 'HT FIELD TEST 12345. Hello, human typing test — commas here.\nSecond paragraph after the break.';
    for (let i = 0; i < text.length; i++) {
      const ch = text.charAt(i);
      if (ch === '\n') HTInput.enter(); else HTInput.typeChar(ch);
      await new Promise((r) => setTimeout(r, 80));
    }

    const verified = await HTInput.waitForText('HT FIELD TEST 12345', 12000);
    const txt = HTInput.readText();

    return { cal, focused, verified, textLen: txt.length, tail: txt.slice(-120), elapsedMs: Date.now() - t0 };
  } catch (e) {
    return { error: String((e && e.stack) || e) };
  }
})()