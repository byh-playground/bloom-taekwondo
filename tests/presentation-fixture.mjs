export async function holdPresentation(page) {
    await page.evaluate(() => {
        const schedule = window.requestAnimationFrame.bind(window);
        const held = [];
        let blocked = true;
        window.__frameHeld = false;
        window.requestAnimationFrame = (callback) =>
            schedule((time) => {
                if (blocked) {
                    held.push(callback);
                    window.__frameHeld = true;
                } else callback(time);
            });
        window.resumeRender = () => {
            blocked = false;
            window.requestAnimationFrame = schedule;
            for (const callback of held) schedule(callback);
            delete window.resumeRender;
        };
    });
    await page.waitForFunction(() => window.__frameHeld, null, { polling: 20 });
}
