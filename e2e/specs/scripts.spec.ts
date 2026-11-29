import { expect, test } from '../fixtures/trufos-app';
import { responseStatus, selectRequest, sendRequest, setScript, setUrl } from '../helpers/ui';

// The only test that runs a script in the packaged app, so it also checks that the QuickJS
// WebAssembly is bundled where the main process finds it.
test('runs the post-response script of a request', async ({ trufos, echoServer }) => {
  const { window } = trufos;

  await selectRequest(window, 'Example Request');
  await setUrl(window, echoServer.url('/json'));
  await setScript(
    window,
    'Post-Response',
    "const { message } = await trufos.response.json(); console.log('message:', message);"
  );
  await sendRequest(window);
  await expect(responseStatus(window)).toContainText('200 OK');

  await window.getByRole('button', { name: 'Request history' }).click();
  await window.getByRole('list', { name: 'Request history' }).getByRole('button').click();
  const details = window.getByRole('region', { name: 'History entry' });
  await details.getByRole('tab', { name: /^Console/ }).click();
  await expect(details).toContainText('hello from the trufos e2e suite');
});
