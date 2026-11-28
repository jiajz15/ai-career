"""Prepare the pinned connector's isolated browser and probe real BOSS access."""
import json
import sys
from pathlib import Path
from jobfindsme.connectors import boss_zhipin as boss

if sys.argv[1] == 'connect':
    profile = Path(sys.argv[2]) / 'jobfindsme' / 'chrome-profile'
    profile.mkdir(parents=True, exist_ok=True, mode=0o700)
    boss.BOSS_PROFILE_DIR = str(profile)
    original = boss._chrome_command
    boss._chrome_command = lambda chrome, profile, urls: [*original(chrome, profile, urls), '--remote-debugging-address=127.0.0.1']
    result = boss.setup_chrome(('boss',))
    # An existing bridge may have no BOSS tab. Open one without replacing any page.
    if result['ok'] and boss._cdp_reachable():
        try:
            session = boss._CDPSession()
            try:
                session.send('Target.createTarget', {'url': boss.PLATFORM_LOGIN_URLS['boss'][0]})
            finally:
                session.close()
        except Exception:
            pass  # startup can take several seconds; the later real probe is authoritative
    print(json.dumps({'ok': result['ok'], 'message': '请在专用浏览器中登录BOSS直聘；登录后将自动检测并搜索。' if result['ok'] else result['message']}))
else:
    from jobfindsme.doctor import Doctor
    result = Doctor._boss_login()
    print(json.dumps({'ok': result.ok, 'message': 'BOSS连接成功，可以读取岗位' if result.ok else result.message}))
