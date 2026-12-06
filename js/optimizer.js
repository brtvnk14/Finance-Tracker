(function(){
  'use strict';
  const FT=window.FT=window.FT||{};
  function scenario(loan,kind,value){
    const base=FT.Loans.schedule(loan), balance0=Math.max(0,+loan.balance||0), scheduled=(loan.rateChanges||[]).filter(function(c){return !c.applied;}).slice().sort(function(a,b){return a.from.localeCompare(b.from);}),pre=(loan.prepayments||[]).slice();
    let balance=balance0,rate=+loan.rate||0,emi=+loan.emi||0,interestTotal=0,month=0,series=[balance];
    for(;month<1200&&balance>.005;month++){
      const date=new Date();date.setDate(1);date.setMonth(date.getMonth()+month+1);const ym=date.toISOString().slice(0,7),change=scheduled.find(function(c){return c.from.slice(0,7)===ym;});
      if(change){rate=+change.rate||0;if(change.mode==='emi'){const r=rate/1200,n=Math.max(1,(+loan.tenure||240)-month);emi=r?balance*r/(1-Math.pow(1+r,-n)):balance/n;}}
      let interest=balance*rate/1200;if(emi<=interest+.001&&kind!=='extra')break;
      let pay=emi;
      if(kind==='extra')pay+=value;
      if(kind==='step')pay*=Math.pow(1+value/100,Math.floor(month/12));
      if(kind==='bonus'&&month%12===11)pay+=value;
      if(kind==='lump'&&month===0)balance=Math.max(0,balance-value);
      const scheduledPre=pre.filter(function(p){return p.date.slice(0,7)===ym;}).reduce(function(s,p){return s+(+p.amount||0);},0);
      interest=balance*rate/1200;const principal=Math.min(balance,Math.max(0,pay-interest));balance=Math.max(0,balance-principal-scheduledPre);interestTotal+=interest;series.push(balance);
    }
    return{months:month,totalInterest:interestTotal,interestSaved:base.totalInterest-interestTotal,monthsSaved:Math.max(0,base.months-month),series:series,baseline:base};
  }
  function refinance(loan,rate,tenure,fee){
    rate=Math.max(0,+rate||0);tenure=Math.max(1,+tenure||1);fee=Math.max(0,+fee||0);const bal=Math.max(0,+loan.balance||0),r=rate/1200,emi=r?bal*r/(1-Math.pow(1+r,-tenure)):bal/tenure;
    let b=bal,interest=0,months=0,series=[b];for(;months<1200&&b>.005;months++){const i=b*r;if(emi<=i+.001)break;b=Math.max(0,b-(emi-i));interest+=i;series.push(b);}
    const current=FT.Loans.schedule(loan),net=current.totalInterest-interest-fee,monthlySaving=bal*Math.max(0,(+loan.rate-rate))/1200,breakEven=monthlySaving>0?Math.ceil(fee/monthlySaving):null;
    return{months:months,emi:emi,totalInterest:interest,fee:fee,netSavings:net,interestSaved:net,monthsSaved:Math.max(0,current.months-months),breakEvenMonth:breakEven,verdict:net>0?'Potential savings':'Not beneficial',series:series};
  }
  function render(root){
    const loans=FT.Storage.state.loans||[];
    root.innerHTML='<section class="panel"><h1>Loan Optimizer</h1><label>Loan <select id="opt-loan">'+loans.map(function(l){return'<option value="'+FT.ui.esc(l.id)+'">'+FT.ui.esc(l.name)+'</option>';}).join('')+'</select></label><div class="opt-controls"><label>Extra monthly payment <input id="opt-extra" type="number" min="0" value="5000"></label><label>Yearly EMI step-up % <input id="opt-step" type="number" min="0" step="0.5" value="5"></label><label>Lump sum now <input id="opt-lump" type="number" min="0" value="50000"></label><label>Annual bonus lump sum <input id="opt-bonus" type="number" min="0" value="25000"></label></div><h2>Scenario Comparison</h2><div id="opt-table"></div><h2>Loan Balance Over Time</h2><canvas id="opt-chart" data-height="280"></canvas><section class="card"><h2>Refinance / Balance-Transfer Check</h2><div class="opt-controls"><label>New annual rate (%) <input id="opt-rate" type="number" min="0" step="0.01"></label><label>New tenure (months) <input id="opt-tenure" type="number" min="1" max="1200"></label><label>Processing fee <input id="opt-fee" type="number" min="0"></label></div><div id="opt-refi"></div></section></section>';
    if(!loans.length){root.querySelector('#opt-table').textContent='Add a loan to compare payoff scenarios.';return;}
    const q=function(id){return root.querySelector(id);},controls=['#opt-loan','#opt-extra','#opt-step','#opt-lump','#opt-bonus','#opt-rate','#opt-tenure','#opt-fee'].map(q);
    function draw(){const loan=loans.find(function(l){return l.id===controls[0].value;})||loans[0];if(!controls[5].value)controls[5].value=loan.rate;if(!controls[6].value)controls[6].value=loan.tenure;
      const values=[scenario(loan,'base',0),scenario(loan,'extra',+controls[1].value),scenario(loan,'step',+controls[2].value),scenario(loan,'lump',+controls[3].value),scenario(loan,'bonus',+controls[4].value)],names=['Current schedule','Extra monthly','Yearly step-up','Lump sum now','Annual bonus'],desc=['Current assumptions.','Adds this amount to each EMI.','Raises EMI each year.','Reduces principal now.','Adds a lump sum every 12 months.'];
      q('#opt-table').innerHTML='<table><thead><tr><th>Option</th><th>Months</th><th>Debt-free by</th><th>Total interest</th><th>Interest saved</th><th>Months saved</th><th>Explanation</th></tr></thead><tbody>'+values.map(function(x,i){return'<tr><td>'+names[i]+'</td><td>'+x.months+'</td><td>'+FT.ui.esc(FT.Loans.monthLabel(x.months))+'</td><td>'+FT.ui.fmt(x.totalInterest)+'</td><td>'+FT.ui.fmt(x.interestSaved)+'</td><td>'+x.monthsSaved+'</td><td>'+desc[i]+'</td></tr>';}).join('')+'</tbody></table>';
      const n=Math.max.apply(null,values.map(function(v){return v.series.length;})),labels=Array.from({length:n},function(_,i){return i?FT.Loans.monthLabel(i):'Now';});FT.Charts.multiLine(q('#opt-chart'),labels,values.map(function(x,i){return{name:names[i],values:x.series};}));
      const refi=refinance(loan,+controls[5].value,+controls[6].value,+controls[7].value);q('#opt-refi').textContent='New EMI '+FT.ui.fmt(refi.emi)+' · Net interest savings after fee '+FT.ui.fmt(refi.netSavings)+' · Break-even '+(refi.breakEvenMonth==null?'Not reached':refi.breakEvenMonth+' months')+' · '+refi.verdict;
    }
    controls.forEach(function(c){c.addEventListener('input',draw);c.addEventListener('change',draw);});draw();
  }
  FT.Optimizer={scenario:scenario,refinance:refinance,render:render};FT.App.register({id:'loan-optimizer',label:'Loan Optimizer',render:render});
}());
