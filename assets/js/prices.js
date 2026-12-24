/* The list and the disclosures are usable without JavaScript. */
(() => {
 const $ = selector => document.querySelector(selector);
 const sidebar = $('.categories'), tools = $('.catalog-tools');
 const select = $('#choose'), find = $('#find-work'), clear = $('#clear-query');
 const buttons = Array.from(sidebar.querySelectorAll('button'));
 const labels = new Map(buttons.map(button => [button.dataset.group, button.querySelector('span').textContent]));
 const roots = [
   [/^масл|^олив/,'олив'], [/^цеп|^ланцю|^ціпок/,'ланцюг'], [/^рем(ен|ін)/,'ремен'],
   [/^ходов|^підвіс/,'підвіс'], [/^рульов|^кермов/,'кермо'], [/^тормоз|^гальм/,'гальм'],
   [/^двигун|^мотор/,'двигун'], [/^колод/,'колод'], [/^свіч/,'свіч'], [/^діагност/,'діагност'],
   [/^цилінд/,'циліндр'], [/^в6$/,'v6'], [/^в8$/,'v8'], [/^р(1\d|2[012])$/,'r$1'],
   [/^замін/,'замін'], [/^генератор/,'генератор'], [/^фільтр/,'фільтр'], [/^розвал/,'розвал'],
   [/^кондиц/,'кондиц'], [/^заправ/,'заправ'], [/^техобслуговув/,'техобслуговування'],
   [/^(?:пофарб|покрас|фарб|маляр)/,'фарб'], [/^зчепл|^щепл/,'зчепл'], [/^чепл/,'зчепл']
 ];
 const normalize = text => text.toLowerCase().replace(/[’ʼ‘`']/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(/\s+/u)
  .filter(w=>w && !['і','й','та','або','в','з','у','на','для','із'].includes(w))
  .map(w=>{
    if(w==='то')return 'техобслуговування';
    for(const [re,to] of roots) if(re.test(w)) return to.includes('$')?w.replace(re,to):to;
    return w.length>=5?w.replace(/(?:ами|ями|ого|ому|ої|их|ів|ом|ою|ею|а|я|у|ю|і|и|е|о|й|ь)$/u,''):w;
  });
 const works = Array.from(document.querySelectorAll('.job'),item => {
   const text = [item.querySelector('.job-name b').textContent,item.querySelector('.job-name small').textContent,labels.get(item.dataset.kind),item.dataset.words].join(' ');
   return {item,words:normalize(text)};
 });
 function filter(){
   const selection=select.value, tokens=normalize(find.value);
   const queryIsGlobal = tokens.length && selection==='all';
   let count=0;
   works.forEach(({item,words})=>{
     const visible=(selection==='all'||selection===item.dataset.kind)
       && tokens.every(word=>words.some(candidate=>candidate.startsWith(word)));
     if(!visible)item.open=false;
     item.hidden=!visible;
     if(visible)count++;
   });
   buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.group===selection)));
   clear.hidden=!find.value;
   $('#zero').hidden=count>0;
   $('#num-jobs').textContent='· '+count;
   $('#match-count').textContent=(queryIsGlobal?'Усі категорії':labels.get(selection))+'. Знайдено робіт — '+count;
 }
 function goTop(){
   if($('#catalog').getBoundingClientRect().top < $('header').offsetHeight) $('#catalog').scrollIntoView({block:'start'});
 }
 function choose(value){
   select.value=value;
   filter();
   goTop();
 }
 buttons.forEach(b=>b.addEventListener('click',()=>choose(b.dataset.group)));
 select.addEventListener('change',()=>choose(select.value));
 find.addEventListener('input',()=>{filter();goTop()});
 find.addEventListener('keydown',e=>{if(e.key==='Enter')find.blur()});
 clear.addEventListener('click',()=>{find.value='';filter();goTop();find.focus({preventScroll:true})});
 $('#reset-all').addEventListener('click',()=>{find.value='';choose('all');find.focus({preventScroll:true})});
 // Keep the explanation visible even when a row is just above the phone's action bar.
 $('#works').addEventListener('toggle',event=>{
   const item=event.target;
   if(!item.open || item.hidden) return;
   const rail=document.querySelector('.rail').getBoundingClientRect().height;
   const ceiling=$('header').offsetHeight+tools.offsetHeight+8;
   const box=item.getBoundingClientRect();
   const shift=Math.min(box.top-ceiling,box.bottom-innerHeight+rail+12);
   if(shift>0 || box.top<ceiling)window.scrollBy(0,shift);
 },true);
 window.addEventListener('pageshow',filter);
 if (matchMedia('(max-width: 820px)').matches) find.placeholder='Знайти роботу або деталь';
 sidebar.hidden=tools.hidden=false;
 filter();
})();
