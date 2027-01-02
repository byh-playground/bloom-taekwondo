const id = (name) => document.getElementById(name);
export class Panel {
    element = id('panel');
    show(title, actions, text = '') {
        this.element.classList.remove('guide-panel');
        const content = id('content');
        content.replaceChildren();
        id('heading').textContent = title;
        if (text) {
            const p = document.createElement('p');
            p.textContent = text;
            content.append(p);
        }
        for (const [label, action] of actions) {
            const button = document.createElement('button');
            button.textContent = label;
            if (!content.querySelector('button')) button.className = 'primary';
            button.onclick = action;
            content.append(button);
        }
        if (!this.element.open) this.element.showModal();
        content.querySelector('button')?.focus({ preventScroll: true });
    }
    close() {
        this.element.close();
    }
    link(url) {
        const input = document.createElement('input');
        input.readOnly = true;
        input.value = url;
        input.setAttribute('aria-label', '친구 초대 링크');
        input.onclick = () => input.select();
        const copy = document.createElement('button');
        copy.textContent = '링크 복사';
        copy.onclick = async () => {
            try {
                await navigator.clipboard.writeText(url);
                copy.textContent = '복사했어요';
            } catch {
                input.select();
                copy.textContent = '선택한 주소를 복사하세요';
            }
        };
        id('content').prepend(input, copy);
    }
}
