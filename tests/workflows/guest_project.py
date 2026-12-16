"""Playwright regression for a clean, isolated WebOS guest desktop."""
import json
import re
import struct

from playwright.sync_api import expect


def check_project(page, *, touch=False, capture=lambda name: None):
    """Run only on an empty temporary workspace with no open apps."""
    def press(node):
        node.tap() if touch else node.click()

    def button(scope, name):
        return scope.get_by_role("button", name=name, exact=True).first

    def launch(category, name):
        press(page.locator('.panel .app-menu-button').first)
        for i, label in enumerate([category, name]):
            entry = page.locator(f'.menu-pane[data-depth="{i}"]').get_by_role("menuitem", name=label, exact=True)
            entry.press('Enter')

    page.locator(".panel .app-menu-button").first.wait_for()
    assert page.evaluate("async () => (await workspaceMirrorContext()).storage") == 'temporary'
    app = page.locator('.window.focused[data-app-id=replicad]')
    ui = app.locator('.replicad-app')
    status = ui.locator('.app-status')
    files = page.locator('.window:has(.webos-files-browser)')
    dialog = page.get_by_role('dialog')
    width = ui.get_by_label('Width or diameter (mm)', exact=True)
    project = 'Model.replicad.json'
    model = 'Model.stl'

    def activate(app_id, window_id):
        press(page.locator(f'.task[data-app="{app_id}"]').first)
        press(page.locator(f'.task-popup button[data-window-id="{window_id}"]'))

    def row(name):
        return files.locator(f'span[title="{name}"]')

    def select(name):
        if not files.locator('bdi').filter(has_text=name).count():
            press(row(name))
        expect(files.locator('bdi').filter(has_text=name).first).to_be_visible()

    def download(name):
        select(name)
        with page.expect_download(timeout=15000) as item:
            press(button(files, 'Download'))
        assert item.value.suggested_filename == name
        return item.value.path().read_bytes()

    def minimize():
        press(button(app, 'Minimize'))
        if not files.is_visible():
            activate('files', files.get_attribute('data-window'))
        expect(files).to_be_visible()

    launch('3D Printing', 'Primitive 3D Modeler (Replicad)')
    expect(status).to_contain_text('Ready.', timeout=20000)
    expect(ui).to_contain_text('Guest files are temporary.')
    assert ui.evaluate('n=>n.scrollWidth<=n.clientWidth')
    press(button(ui, 'Build preview'))
    expect(ui.locator('.replicad-preview-note')).to_contain_text(re.compile(r'32[,.\s]?000'), timeout=55000)
    press(button(ui, 'Save project'))
    expect(status).to_contain_text('Project saved in this browser tab.')
    press(button(ui, 'Create model'))
    expect(status).to_contain_text('Saved /Model.stl', timeout=35000)
    capture('export')
    # A second save from another tab-local consumer keeps the same digest.
    # A confirmed replacement must still refer to the original entry.
    width.fill('47')
    press(button(ui, 'Create model'))
    expect(dialog).to_contain_text('Replace /Model.stl')
    await_replacement = """async () => {
      const ctx = await workspaceMirrorContext();
      if(ctx.storage !== 'temporary')throw Error('Disposable guest tab required');
      const old = await ctx.files.read('/Model.stl');
      const next = await ctx.files.write('/Model.stl', old.data, old.version,
        {previousRevision:old.acceptedRevision});
      return old.version === next.version && next.acceptedRevision !== old.acceptedRevision;
    }"""
    assert page.evaluate(await_replacement)
    press(button(dialog, 'Replace'))
    expect(status).to_contain_text('Could not create model', timeout=35000)
    expect(width).to_have_value('47')
    capture('stale-export')
    width.fill('40')
    press(button(ui, 'Save project'))
    expect(status).to_contain_text('Project saved')
    press(button(app, 'Close'))
    expect(app).to_have_count(0)
    launch('System Tools', 'Files')
    stl = download(model)
    count = struct.unpack_from('<I', stl, 80)[0]
    assert len(stl) == 84 + 50 * count
    xs = [struct.unpack_from('<f', stl, 96 + 50 * i + 12 * j)[0] for i in range(count) for j in range(3)]
    assert max(xs) - min(xs) == 40
    original = download(project)
    assert json.loads(original)['width'] == 40
    press(button(files, 'Open'))
    expect(status).to_contain_text('Project opened')
    initial = app.get_attribute('data-window')
    width.fill('53')
    minimize()
    select(project)
    press(button(files, 'Open'))
    expect(width).to_have_value('53')
    assert app.get_attribute('data-window') == initial
    minimize()
    select(project)
    press(button(files, 'Rename'))
    dialog.locator('input').fill('Moved.replicad.json')
    press(button(dialog, 'Rename'))
    expect(row('Moved.replicad.json')).to_be_visible()
    with page.expect_file_chooser() as picker:
        press(button(files, 'Upload'))
    picker.value.set_files(dict(name=project, mimeType='application/json', buffer=original))
    expect(row(project)).to_be_visible()
    expect(files.locator('.webos-files-browser')).to_have_attribute('aria-busy', 'false')
    select(project)
    press(button(files, 'Open'))
    expect(status).to_contain_text('Project opened')
    expect(width).to_have_value('40')
    assert app.get_attribute('data-window') != initial
    press(button(app, 'Close'))
    if touch and files.is_visible():
        press(button(files, 'Minimize'))
    activate('replicad', initial)
    expect(width).to_have_value('53')
    expect(app.locator('.caption-text')).to_contain_text('Previous version')
    expect(ui.locator('.replicad-file-warning')).to_contain_text('saved project changed')
    press(button(ui, 'Save project'))
    expect(status).to_contain_text('Could not save project')
    capture('blocked')
    press(ui.get_by_text('Project location', exact=True))
    ui.get_by_label('Parameters file path').fill('/Recovered')
    press(button(ui, 'Save project'))
    expect(status).to_contain_text('Project saved')
    expect(app.locator('.caption-text')).not_to_contain_text('Previous version')
    capture('saved-copy')
    minimize()
    assert download(project) == download('Moved.replicad.json') == original
    assert json.loads(download('Recovered.replicad.json'))['width'] == 53
    press(button(files, 'Open'))
    expect(width).to_have_value('53')
    assert app.get_attribute('data-window') == initial
