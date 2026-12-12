import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { defineContentScript } from 'wxt/utils/define-content-script';

export default defineContentScript({
  matches: ['https://kakuyomu.jp/works/*/episodes/*'],
  async main(ctx) {
    const ui = await createShadowRootUi(ctx, {
      name: 'bunkodeck-panel',
      position: 'inline',
      anchor: 'body',
      onMount(container) {
        const panel = document.createElement('div');
        panel.textContent = 'BunkoDeck';
        container.append(panel);
        return panel;
      },
    });
    ui.mount();
  },
});
