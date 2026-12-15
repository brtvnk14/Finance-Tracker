(function () {
  'use strict';
  const FT = window.FT = window.FT || {};

  function norm(value) { return String(value == null ? '' : value).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(); }
  function words(value) {
    const generic = new Set(['the','and','from','to','for','bank','banks','ltd','limited','loan','emi','card','credit','debit','home','personal','insurance','policy','premium','payment','paid','pay','nach','ach','ecs','account','acct','imps','upi','neft','transfer','trf','sms','inr','rs']);
    return norm(value).split(' ').filter(function (word) { return word.length >= 3 && !generic.has(word); });
  }
  function hits(text, name) {
    const hay = ' ' + norm(text) + ' ', needles = words(name);
    let count = 0;
    needles.forEach(function (needle) { if (hay.indexOf(' ' + needle + ' ') >= 0) count++; });
    return count;
  }
  function last4(value) { return String(value == null ? '' : value).replace(/\D/g,'').slice(-4); }
  function month(date) { return String(date || '').slice(0,7); }
  function daysApart(a,b) {
    const da=Date.parse(String(a||'')+'T00:00:00'), db=Date.parse(String(b||'')+'T00:00:00');
    return Number.isFinite(da)&&Number.isFinite(db)?Math.abs(da-db)/86400000:999;
  }
  function amountMatch(a,b,tolerance) { a=Number(a)||0;b=Number(b)||0;return b>0&&Math.abs(a-b)<=Math.abs(b)*tolerance; }
  function keyOf(kind,id) { return kind+':'+id; }

  function candidate(state,row,kind,id,label,sure,exists,convertId) {
    return { kind:kind,id:id,key:keyOf(kind,id),label:label,sure:!!sure,exists:!!exists,convertId:convertId||'' };
  }

  function suggest(state,row) {
    state=state||{};row=row||{};
    const text=row.note||'', type=row.type||'expense', amount=Number(row.amount)||0, hay=' '+norm(text)+' ';
    const possible=[];

    if (type==='expense') {
      (state.loans||[]).forEach(function (loan) {
        if (!loan || Number(loan.balance)<=0.5) return;
        const brand=hits(text,(loan.lender||''))*2,name=hits(text,(loan.name||'')),loanType=/\b(home|housing|mortgage)\b/.test(hay)?2:/\b(personal|pl)\b/.test(hay)?2:/\b(car|auto|vehicle)\b/.test(hay)?2:/\b(education|student)\b/.test(hay)?2:/\b(credit.?card|card.?loan)\b/.test(hay)?2:0;
        const emiText=/\b(emi|loan|nach|ach|ecs|instalment|installment|repay|repayment)\b/.test(hay)?2:0;
        const emi=Number(loan.emi)||0, pct=emi&&amount?Math.abs(amount-emi)/emi:1;
        const amountScore=pct<=0.005?3:pct<=0.10?1:-2;
        const score=brand+name+loanType+emiText+amountScore;
        if (score>=4) {
          const exists=(loan.payments||[]).some(function(p){return month(p.date)===month(row.date)&&Math.abs((Number(p.amount)||0)-amount)<=1;});
          possible.push(candidate(state,row,'loan',loan.id,loan.name||loan.lender||'Loan',brand+name+loanType>=4,exists));
        }
      });

      const cardPayment=/\b(credit.?card|cc.?payment|card.?bill|card.?repayment|cardpay|billdesk|cred)\b/.test(hay);
      if (cardPayment) (state.cards||[]).forEach(function(card){
        let score=1,last=last4(row.note),digits=last4(card.last4);
        if(last&&digits&&last===digits)score+=3;
        if(hits(text,card.name||''))score+=2;
        if(hits(text,card.bank||''))score+=2;
        const sure=score>=3||(state.cards||[]).length===1;
        const exists=(state.expenses||[]).some(function(tx){return tx.type==='transfer'&&tx.category==='Card Payment'&&tx.toId===card.id&&Math.abs((Number(tx.amount)||0)-amount)<=1&&daysApart(tx.date,row.date)<=2;});
        possible.push(candidate(state,row,'card',card.id,card.name||card.bank||'Card',sure,exists));
      });

      (state.accounts||[]).forEach(function(account){
        if(account.id===row.accountId)return;
        const transferWords=/\b(to|from|trf|transfer|imps|neft|upi|account|acct|a\/c)\b/.test(hay);
        let score=0,last=last4(row.note),own=last4(account.last4);
        if(last&&own&&last===own)score+=3;
        score+=hits(text,account.name||account.bank||'')*2;
        if(transferWords)score+=2;
        let convertId='';
        (state.expenses||[]).forEach(function(tx){
          if(tx.type==='income'&&!tx.source&&tx.accountId===account.id&&Math.abs((Number(tx.amount)||0)-amount)<=1&&daysApart(tx.date,row.date)<=1)convertId=tx.id;
        });
        if(convertId)score+=2;
        if(score>=4){
          const exists=(state.expenses||[]).some(function(tx){return tx.type==='transfer'&&tx.accountId===row.accountId&&tx.toId===account.id&&Math.abs((Number(tx.amount)||0)-amount)<=1&&daysApart(tx.date,row.date)<=2;});
          const noteEvidence=(last&&own&&last===own)||hits(text,account.name||account.bank||'')>0;
          possible.push(candidate(state,row,'transfer',account.id,'Transfer '+(account.name||account.bank||''),noteEvidence&&transferWords,exists,convertId));
        }
      });

      (state.investments||[]).forEach(function(inv){
        if(!inv||inv.type==='stock')return;
        const textHit=hits(text,inv.name||'')*2,sipWording=/\b(sip|systematic|mutual fund|bse star|nps|ppf|epf)\b/.test(hay)?1:0,typeWord=/\b(nps|ppf|epf)\b/.test(hay)?2:0;
        const sipAmount=Number(inv.sip)||0,pct=sipAmount&&amount?Math.abs(amount-sipAmount)/sipAmount:1;
        const amountScore=pct<=0.005?3:0,score=textHit+sipWording+typeWord+amountScore;
        if(score>=4&&(sipWording||textHit)){
          const exists=(state.expenses||[]).some(function(tx){return tx.source==='sip'&&tx.refId===inv.id&&Math.abs((Number(tx.amount)||0)-amount)<=1&&daysApart(tx.date,row.date)<=3;});
          possible.push(candidate(state,row,'sip',inv.id,inv.name||'SIP',textHit>=2||typeWord>=2,exists));
        }
      });

      (state.insurance||[]).forEach(function(policy){
        if(!policy||policy.active===false||!(Number(policy.premium)>0))return;
        const hayText=' '+norm(text)+' ',policyNo=String(policy.policyNo||'').replace(/\D/g,'');
        let score=0;
        if(policyNo&&norm(text).replace(/[^a-z0-9]/g,'').indexOf(policyNo)>=0)score+=5;
        score+=hits(text,policy.insurer||'')*2+hits(text,policy.name||'');
        if(/\b(insurance|insur|premium|lic)\b/.test(hayText))score+=1;
        const premium=Number(policy.premium)||0,pct=premium&&amount?Math.abs(amount-premium)/premium:1;
        score+=pct<=0.02?3:pct<=0.25?1:-2;
        if(score>=4)possible.push(candidate(state,row,'insurance',policy.id,policy.name||policy.insurer||'Insurance',score>=6,false));
      });

      (state.bills||[]).forEach(function(bill){
        if(!bill||bill.active===false)return;
        const score=hits(text,bill.name||'')?5:0;
        if(score>=4)possible.push(candidate(state,row,'bill',bill.id,bill.name||'Bill',true,false));
      });
    } else if (type==='income') {
      (state.accounts||[]).forEach(function(account){
        if(account.id===row.accountId)return;
        const hayText=' '+norm(text)+' ',last=last4(row.note),own=last4(account.last4);
        let score=(last&&own&&last===own?3:0)+hits(text,account.name||account.bank||'')*2;
        if(/\b(from|credit|credited|received|deposit|imps|upi|neft)\b/.test(hayText))score+=2;
        if(score>=4){
          let convertId='',exists=false;
          (state.expenses||[]).forEach(function(tx){if(tx.type==='expense'&&!tx.source&&tx.accountId===row.accountId&&tx.amount===amount&&daysApart(tx.date,row.date)<=1&&tx.category==='Transfer')convertId=tx.id;});
          (state.expenses||[]).forEach(function(tx){if(tx.type==='transfer'&&tx.toId===row.accountId&&tx.accountId===account.id&&tx.amount===amount&&daysApart(tx.date,row.date)<=2)exists=true;});
          possible.push(candidate(state,row,'transfer',account.id,'Transfer from '+(account.name||account.bank||''),(last&&own&&last===own)||hits(text,account.name||account.bank||'')>0,exists,convertId));
        }
      });
    }

    if (!possible.length) return null;
    const sure=possible.filter(function(x){return x.sure&&(!x.exists);});
    if(sure.length) {
      sure.sort(function(a,b){return (b.sure?1:0)-(a.sure?1:0);});
      return sure[0];
    }
    return possible.find(function(x){return !x.exists;})||possible[0];
  }

  function options(state,row) {
    state=state||{};row=row||{};const list=[];
    if(row.type==='expense') {
      (state.loans||[]).forEach(function(x){if(Number(x.balance)>0.5)list.push({value:keyOf('loan',x.id),label:x.name||x.lender||'Loan',kind:'loan'});});
      (state.cards||[]).forEach(function(x){list.push({value:keyOf('card',x.id),label:x.name||x.bank||'Card',kind:'card'});});
      (state.accounts||[]).forEach(function(x){if(x.id!==row.accountId)list.push({value:keyOf('transfer',x.id),label:'Transfer '+(x.name||x.bank||''),kind:'transfer'});});
      (state.investments||[]).forEach(function(x){if(x.type!=='stock')list.push({value:keyOf('sip',x.id),label:x.name||'SIP',kind:'sip'});});
      (state.insurance||[]).forEach(function(x){if(x.active!==false&&Number(x.premium)>0)list.push({value:keyOf('insurance',x.id),label:x.name||x.insurer||'Insurance',kind:'insurance'});});
      (state.bills||[]).forEach(function(x){if(x.active!==false)list.push({value:keyOf('bill',x.id),label:x.name||'Bill',kind:'bill'});});
    } else {
      (state.accounts||[]).forEach(function(x){if(x.id!==row.accountId)list.push({value:keyOf('transfer',x.id),label:'Transfer from '+(x.name||x.bank||''),kind:'transfer'});});
    }
    return list;
  }

  function resolve(state,row,key) {
    if(!key)return null;
    const parts=String(key).split(':'),kind=parts.shift(),id=parts.join(':'),rowType=row&&row.type;
    if(kind==='loan') { const x=(state.loans||[]).find(function(v){return v.id===id&&Number(v.balance)>0.5;});if(rowType!=='expense'||!x)return null;return candidate(state,row,kind,id,x.name||x.lender||'Loan',false,false); }
    if(kind==='card') { const x=(state.cards||[]).find(function(v){return v.id===id;});if(rowType!=='expense'||!x)return null;return candidate(state,row,kind,id,x.name||x.bank||'Card',false,false); }
    if(kind==='transfer') { const x=(state.accounts||[]).find(function(v){return v.id===id&&v.id!==row.accountId;});if(!x)return null;return candidate(state,row,kind,id,x.name||x.bank||'Transfer',false,false); }
    if(kind==='sip') { const x=(state.investments||[]).find(function(v){return v.id===id&&v.type!=='stock';});if(rowType!=='expense'||!x)return null;return candidate(state,row,kind,id,x.name||'SIP',false,false); }
    if(kind==='insurance') { const x=(state.insurance||[]).find(function(v){return v.id===id&&v.active!==false&&Number(v.premium)>0;});if(rowType!=='expense'||!x)return null;return candidate(state,row,kind,id,x.name||x.insurer||'Insurance',false,false); }
    if(kind==='bill') { const x=(state.bills||[]).find(function(v){return v.id===id&&v.active!==false;});if(rowType!=='expense'||!x)return null;return candidate(state,row,kind,id,x.name||'Bill',false,false); }
    return null;
  }

  function addMonths(date,months) {
    const d=new Date(String(date||'')+'T12:00:00');if(!Number.isFinite(d.getTime()))return '';
    const day=d.getDate();d.setDate(1);d.setMonth(d.getMonth()+months);d.setDate(Math.min(day,new Date(d.getFullYear(),d.getMonth()+1,0).getDate()));
    return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  }

  function apply(state,row,link,ctx) {
    ctx=ctx||{};if(!link)return false;
    const live=resolve(state,row,link.key||keyOf(link.kind,link.id));if(!live)return false;
    const kind=live.kind,id=live.id,amount=Number(row.amount)||0,accountId=ctx.accountId||row.accountId||'',date=row.date||new Date().toISOString().slice(0,10);
    if(kind==='loan') {
      if(ctx.applyLinks===false)return false;
      const loan=(state.loans||[]).find(function(x){return x.id===id;});if(!loan)return false;
      const due=(Number(loan.balance)||0)*(Number(loan.rate)||0)/1200,principal=Math.min(Number(loan.balance)||0,Math.max(0,amount-due));
      if(Number(loan.balance)-principal<=0.005)return false;
      const paymentId=FT.Storage.uid('payment');
      loan.balance=Math.max(0,(Number(loan.balance)||0)-principal);
      loan.payments=loan.payments||[];loan.payments.push({id:paymentId,date:date,amount:amount,interest:due,principal:principal,accountId:accountId,txId:paymentId});
      state.expenses.push({id:FT.Storage.uid('tx'),type:'expense',date:date,amount:amount,accountId:accountId,category:'EMI',note:row.note||loan.name,source:'emi',refId:loan.id,paymentId:paymentId,recurId:'',tags:[],receipt:'',splitId:''});
      if(ctx.adjust!==false&&accountId&&FT.Accounts) { try { FT.Accounts.adjust(state,accountId,-amount); } catch (_) {} }
      else if(ctx.adjust===false&&accountId&&FT.Accounts) { /* Account balance remains unchanged. */ }
      return true;
    }
    if(kind==='card') {
      if(ctx.applyLinks===false)return false;
      const card=(state.cards||[]).find(function(x){return x.id===id;});if(!card)return false;
      if(ctx.adjust!==false&&accountId&&FT.Accounts){try{FT.Accounts.adjust(state,accountId,-amount);}catch(_){return false;}}
      if(ctx.applyLinks!==false){
        card.outstanding=Math.max(0,(Number(card.outstanding)||0)-amount);
        card.payments=card.payments||[];card.payments.push({id:FT.Storage.uid('cardpay'),date:date,amount:amount});
      }
      state.expenses.push({id:FT.Storage.uid('tx'),type:'transfer',toId:card.id,date:date,amount:amount,accountId:accountId,category:'Card Payment',note:row.note||card.name,source:'',refId:'',paymentId:'',recurId:'',tags:[],receipt:'',splitId:''});
      return true;
    }
    if(kind==='transfer') {
      const account=(state.accounts||[]).find(function(x){return x.id===id;});if(!account)return false;
      if(link.convertId){
        const leg=(state.expenses||[]).find(function(tx){return tx.id===link.convertId;});
        if(leg){leg.type='transfer';leg.category='Transfer';leg.accountId=account.id;leg.toId=row.accountId||account.id;leg.toId=leg.type==='transfer'?leg.toId:leg.toId;leg.note=row.note||leg.note;}
        if(ctx.adjust!==false&&row.accountId&&FT.Accounts){try{FT.Accounts.adjust(state,row.accountId,row.type==='expense'?-amount:-amount);}catch(_){return false;}}
        return true;
      }
      const from=row.type==='expense'?accountId:id,to=row.type==='expense'?id:(accountId||id);
      if(row.type==='expense'){state.expenses.push({id:FT.Storage.uid('tx'),type:'transfer',date:date,amount:amount,accountId:accountId||id,toId:id,category:'Transfer',note:row.note||'Account transfer',source:'',refId:'',paymentId:'',recurId:'',tags:[],receipt:'',splitId:''});}
      else {state.expenses.push({id:FT.Storage.uid('tx'),type:'transfer',date:date,amount:amount,accountId:id,toId:accountId||id,category:'Transfer',note:row.note||'Account transfer',source:'',refId:'',paymentId:'',recurId:'',tags:[],receipt:'',splitId:''});}
      if(ctx.adjust!==false&&FT.Accounts){
        try{
          if(row.type==='expense'){if(accountId)FT.Accounts.adjust(state,accountId,-amount);FT.Accounts.adjust(state,id,amount);}
          else {if(id)FT.Accounts.adjust(state,id,-amount);if(accountId)FT.Accounts.adjust(state,accountId,amount);}
        }catch(_){state.expenses.pop();return false;}
      }
      return true;
    }
    if(kind==='sip') {
      if(ctx.applyLinks===false)return false;
      const holding=(state.investments||[]).find(function(x){return x.id===id;});if(!holding)return false;
      if(ctx.applyLinks!==false){holding.invested=(Number(holding.invested)||0)+amount;holding.value=(Number(holding.value)||0)+amount;}
      state.expenses.push({id:FT.Storage.uid('tx'),type:'expense',date:date,amount:amount,accountId:accountId,category:'SIP',note:row.note||holding.name,source:'sip',refId:id,paymentId:'',recurId:'',tags:[],receipt:'',splitId:''});
      if(ctx.adjust!==false&&accountId&&FT.Accounts){try{FT.Accounts.adjust(state,accountId,-amount);}catch(_){return false;}}
      if(FT.Recurring&&typeof FT.Recurring.markPosted==='function')FT.Recurring.markPosted(state,id,date);
      return true;
    }
    if(kind==='insurance'||kind==='bill') {
      if(ctx.applyLinks===false)return false;
      if(kind==='insurance'){
        const policy=(state.insurance||[]).find(function(x){return x.id===id;});if(!policy)return false;
        const diff=daysBetween(policy.nextDue,date);
        if(diff>=-45&&diff<=45){
          if(policy.freq==='once')policy.active=false;else policy.nextDue=addMonths(policy.nextDue,policy.freq==='monthly'?1:policy.freq==='quarterly'?3:policy.freq==='halfyearly'?6:12);
        }
        state.expenses.push({id:FT.Storage.uid('tx'),type:'expense',date:date,amount:amount,accountId:accountId,category:'Insurance',note:row.note||policy.name,source:'',refId:policy.id,paymentId:'',recurId:'',tags:[],receipt:'',splitId:''});
      }else{
        const bill=(state.bills||[]).find(function(x){return x.id===id;});if(!bill)return false;
        if(bill.nextDue&&daysBetween(bill.nextDue,date)>=-45&&daysBetween(bill.nextDue,date)<=45){
          if(bill.freq==='once')bill.active=false;else bill.nextDue=addMonths(bill.nextDue,bill.freq==='weekly'?7/30:bill.freq==='quarterly'?3:bill.freq==='halfyearly'?6:bill.freq==='yearly'?12:1);
        }
        state.expenses.push({id:FT.Storage.uid('tx'),type:'expense',date:date,amount:amount,accountId:accountId,category:bill.category||bill.name,note:row.note||bill.name,source:'',refId:bill.id,paymentId:'',recurId:'',tags:[],receipt:'',splitId:''});
      }
      if(ctx.adjust!==false&&accountId&&FT.Accounts){try{FT.Accounts.adjust(state,accountId,-amount);}catch(_){return false;}}
      return true;
    }
    return false;
  }

  function daysBetween(a,b) { return daysApart(a,b)*((Date.parse(String(a)+'T00:00:00')<=Date.parse(String(b)+'T00:00:00'))?1:-1); }

  function pairBatch(rows) {
    rows=Array.isArray(rows)?rows:[];
    const used=new Set();
    rows.forEach(function(row,index){if(row.src==null)row.src=index;});
    rows.forEach(function(expense){
      if(expense.type!=='expense'||used.has(expense.src)||expense.pairKey)return;
      for(let i=0;i<rows.length;i++){const income=rows[i];if(income.type==='income'&&used.has(income.src)===false&&Math.abs((Number(income.amount)||0)-(Number(expense.amount)||0))<=0.01&&daysApart(income.date,expense.date)<=1){
        const pairKey='transfer:'+((income.accountId||expense.accountId||''));
        expense.pairKey=pairKey;income.paired=pairKey;used.add(expense.src);used.add(income.src);break;
      }}
    });
    return rows;
  }

  FT.Links={suggest:suggest,options:options,resolve:resolve,apply:apply,pairBatch:pairBatch,keyOf:keyOf};
}());
