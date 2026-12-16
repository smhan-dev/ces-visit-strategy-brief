import test from 'node:test';
import assert from 'node:assert/strict';
import {homepage,isPublicIPv4,publicSummary} from './website.mjs';
test('공개 홈페이지 외의 주소와 로컬 주소는 조회 전에 제외합니다',()=>{
  for(const bad of ['http://example.org','https://x@example.org','https://example.org:1000',
    'https://example.org/x.pdf','https://example.org/?private=1','https://127.0.0.1','https://[::1]'])
    assert.throws(()=>homepage(bad));
  assert.equal(homepage('https://example.org/ko/').pathname,'/ko/');
  for(const addr of ['127.0.0.1','10.0.0.1','192.168.1.1','169.254.1.1','100.64.1.1','::1'])assert.ok(!isPublicIPv4(addr));
});
test('페이지 소개 문구만 가져오고 고객 정보나 실행 코드는 포함하지 않습니다',()=>{
  assert.equal(publicSummary('<meta content="물류 로봇을 설계합니다." name="description"><script><p>실행 코드 출력은 안 됩니다.</p></script><p>hello@example.org</p>'),'물류 로봇을 설계합니다.');
  assert.throws(()=>publicSummary('<p>hi</p>'));
  assert.throws(()=>publicSummary('<script><p>잘려서 남은 코드가 출력되지 않습니다.</p>'));
});
