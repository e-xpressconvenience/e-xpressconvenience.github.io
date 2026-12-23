// Staff-assisted catalogue matching. Product IDs are exact, never family titles.
// Only item IDs, options and quantities are carried across. No customer details.
(function(root,make){
  const api=make();
  if(typeof module==='object'&&module.exports)module.exports=api;else root.XpQuote=api;
})(globalThis,()=>{
  function quote(reference,products,cart,options){
    const rows=products.filter(p=>cart[p.id]).map(p=>{
      const variant=(p.optionLabel||p.category==='sneakers')?String(options[p.id]||'').trim():'standard';
      return cart[p.id]+' | '+encodeURIComponent(p.id)+' | '+encodeURIComponent(variant);
    });
    return ['Stock ref '+reference,...rows,'End stock list'].join('\n');
  }
  function match(text,items){
    const lines=text.trim().split(/\r?\n/);
    const ref=/^Stock ref (XP-[A-F0-9-]{12,40})$/.exec(lines.shift())?.[1];
    if(!ref||lines.pop()!=='End stock list'||!lines.length||lines.length>100)
      throw Error('Paste just the stock list including its first and last lines.');
    const found=new Map();
    for(const row of lines){
      const [qty,id,key,...extra]=row.split(' | ');
      if(extra.length||!/^[1-9][0-9]?$/.test(qty)||!id||!key)throw Error('Missing size, variant or quantity. Verify the whole order manually.');
      const product=decodeURIComponent(id),variant=decodeURIComponent(key);
      const matches=items.filter(i=>i.product===product&&i.variant===variant);
      if(matches.length!==1)throw Error('No exact match at this shop for '+product+' · '+variant+'. Check the branch, item and variant.');
      const item=matches[0];
      if(found.has(item.sku))throw Error('Repeated item. Check the quote.');
      if(!item.fresh||item.review||item.qty-item.held<Number(qty))throw Error('Check stock for '+item.label+' · '+item.variant+' before reserving.');
      found.set(item.sku,{sku:item.sku,qty:Number(qty)});
    }
    return {ref,lines:[...found.values()]};
  }
  return {quote,match};
});
