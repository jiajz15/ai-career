#!/usr/bin/env python3
"""External MCP fixture: one job batch followed by a cancellable long search."""
import json
import pathlib
import signal
import sys
import time

if '-c' in sys.argv:
    sys.exit(0)
root = pathlib.Path(__file__).parent
if any(arg.endswith('boss-browser.py') for arg in sys.argv):
    print(json.dumps({'ok': True, 'message': 'fixture browser ready'}))
    sys.exit(0)
(root / 'started').write_text('started')

def stop(*_):
    (root / 'stopped').write_text('stopped')
    sys.exit(0)

signal.signal(signal.SIGTERM, stop)
for line in sys.stdin:
    request = json.loads(line)
    if 'id' not in request:
        continue
    method = request.get('method')
    if method == 'initialize':
        result = {'protocolVersion': request['params']['protocolVersion'], 'capabilities': {'tools': {}}, 'serverInfo': {'name': 'fixture', 'version': '1'}}
    elif method == 'tools/list':
        result = {'tools': [{'name': name, 'description': name, 'inputSchema': {'type': 'object', 'additionalProperties': True}} for name in ['setup', 'search_jobs']]}
    elif method == 'tools/call':
        params = request['params']
        if params['name'] == 'setup':
            resume = pathlib.Path(params['arguments']['resume_path']).read_text()
            assert '\n专业技能\n' in '\n' + resume
            (root / 'snapshot').write_text(resume)
            data = {'ok': True}
        else:
            assert params['arguments']['include_seen'] is False
            counter = root / 'searches'
            count = int(counter.read_text()) + 1 if counter.exists() else 1
            counter.write_text(str(count))
            if count > 1:
                time.sleep(300)
            data = {'count': 1, 'jobs': [{'job': {'title': '产品设计师', 'company': 'Example', 'apply_url': 'https://example.com/job/1', 'source_name': 'fixture', 'locations': ['上海'], 'description_excerpt': 'Figma，5-10年工作经验'}, 'evidence': {}}]}
        result = {'content': [{'type': 'text', 'text': 'fixture'}], 'structuredContent': data}
    else:
        result = {}
    print(json.dumps({'jsonrpc': '2.0', 'id': request['id'], 'result': result}), flush=True)
