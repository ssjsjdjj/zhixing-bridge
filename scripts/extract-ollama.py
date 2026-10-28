from pathlib import Path
import zipfile, json
root = Path(__file__).resolve().parent.parent
target = (root / '.runtime' / 'ollama').resolve()
if not target.is_relative_to(root):
    raise RuntimeError('Ollama directory escaped project')
download = root / '.runtime' / 'downloads'
verified = json.loads((download / 'ollama-verified.json').read_text(encoding='utf-8'))
archive = download / verified['archive']
with zipfile.ZipFile(archive) as z:
    for member in z.infolist():
        path = (target / member.filename).resolve()
        if not path.is_relative_to(target):
            raise RuntimeError('Unsafe archive entry')
    z.extractall(target)
print('Extracted official Ollama into project runtime directory.')
