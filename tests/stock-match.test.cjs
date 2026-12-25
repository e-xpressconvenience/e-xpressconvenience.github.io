const {quote,match}=require('../assets/stock-match.js');
const assert=require('node:assert/strict');
const test=require('node:test');
const items=[{product:'sneaker-blue',variant:'UK 7',sku:'700',fresh:true,qty:3,held:1},
  {product:'sneaker-blue',variant:'UK 8',sku:'800',fresh:true,qty:5,held:0},
  {product:'milk-1L',variant:'standard',sku:'M1',fresh:true,qty:1,held:0}];
const products=[{id:'sneaker-blue',category:'sneakers'},{id:'milk-1L'}];
const ref='XP-DA106F83-A581-40EC';
const code=opt=>quote(ref,products,{'sneaker-blue':2,'milk-1L':1},{'sneaker-blue':opt});
test('Quote matches exact seller SKUs for simple and variable products',()=>{
  assert.deepEqual(match(code('UK 7'),items),{ref,lines:[{sku:'700',qty:2},{sku:'M1',qty:1}]});
  assert.equal(match(code('UK 8'),items).lines[0].sku,'800');
});
test('No guessing or partial matching',()=>{
  for(const value of ['', 'UK 6', '1 x UK 7 and 1 x UK 8'])assert.throws(()=>match(code(value),items));
  assert.throws(()=>match(code('UK 7'),items.slice(0,2)));
  assert.throws(()=>match(code('UK 7').replace('2 |','3 |'),items));
  assert.throws(()=>match(code('UK 7'),[...items,items[0]]));
  assert.throws(()=>match(code('UK 7'),items.map(i=>({...i,review:true}))));
  assert.throws(()=>match(code('UK 7'),items.map(i=>({...i,fresh:false}))));
});

test('Cross-branch comparison respects roles, holds, freshness and whole basket matching',()=>{
  const {compare}=require('../assets/stock-match.js');
  const shop=(name,items,duty='xpress')=>({name,items,duty});
  const shops=[shop('A',items.slice(0,2)),shop('B',items.slice(2)),shop('C',items,'merchant'),
    shop('D',items.map(i=>({...i,fresh:false}))),shop('E',items.map(i=>({...i,held:i.qty})))];
  const result=compare(code('UK 7'),shops);
  assert.deepEqual(result.complete,[]);
  assert.deepEqual(result.lines.map(l=>l.options),[['A'],['B']]);
  assert.deepEqual(compare(code('UK 7'),[...shops,shop('F',items)]).complete,['F']);
  assert.deepEqual(compare(code('UK 9'),shops).lines[0].options,[]);
});
