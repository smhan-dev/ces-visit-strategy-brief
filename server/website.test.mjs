import test from 'node:test';
import assert from 'node:assert/strict';
import {homepage,isPublicIPv4,publicSummary,websiteLookup} from './website.mjs';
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

test('회사 홈페이지의 대표 주소 전환은 한 번만 따르고 새 접속 주소를 확인합니다',async()=>{
  const calls=[];
  const lookup=websiteLookup(async host=>{calls.push(host);return ['93.184.216.34'];},
    async u=>u.hostname==='example.org' ? {location:'https://www.example.org/ko/company'} : '<p>공식 회사 소개와 제품 설명입니다.</p>');
  const result=await lookup({id:'fixture'},{url:'https://example.org'});
  assert.deepEqual(calls,['example.org','www.example.org']);
  assert.match(result.summary,/제품 설명/);
  let requests = 0;
  const addressChange = websiteLookup(
    async host => host === 'www.example.org' ? ['127.0.0.1'] : ['93.184.216.34'],
    async () => { requests++; return {location: 'https://www.example.org/company'}; },
  );
  await assert.rejects(addressChange({id:'fixture'},{url:'https://example.org'}));
  assert.equal(requests, 1);
  for (const location of ['https://other.example.org/about','http://example.org/','/products/download.pdf','/about']) {
    let reads=0;
    const redirect=websiteLookup(async()=>['93.184.216.34'],async()=>{reads++; return {location};});
    await assert.rejects(redirect({id:'fixture'},{url:'https://example.org'}));
    assert.equal(reads,location==='/about' ? 2 : 1);
  }
});
