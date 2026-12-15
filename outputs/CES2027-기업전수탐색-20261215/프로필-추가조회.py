"""Read only public product information for remaining inconclusive CES profiles."""
from pathlib import Path
import runpy
base = Path(__file__).resolve().parent
survey = runpy.run_path(str(base/'소개문없음-홈페이지조사.py'))
read = survey['read_lines']
def unconfirmed():
    scanned = {x['domain'] for x in read('소개문없음-홈페이지대조.jsonl')}
    pending = {x['exhibitor_id'] for x in read('프로필-제품대조.jsonl') if not x['product_keys']}
    return {x['exhibitor_id']: x for x in read('등록별-진행표.jsonl')
            if x['exhibitor_id'] in pending and x['official_domain'] not in scanned}
if __name__ == '__main__':
    survey['main'].__globals__.update(OUT=base/'프로필-추가조회.jsonl',target_registrations=unconfirmed)
    survey['main']()
