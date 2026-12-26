const {mainnets} = require('../dist/src/finance/custody');
const request = txId => ({
  analysisType:'INCOMING', objectType:'TRANSACTION', objectId:txId,
  blockchain:'TRON', coin:mainnets.TRON.tokens.USDT,
});
const analysis = txId => ({
  id:'7dfd8644-9dc1-4ed9-bf15-972e74646673', request:request(txId), lowestScore:92,
  analysis:{assigned:{hasResult:false,result:null},incoming:{hasResult:true,result:{
    score:92, severity:'LOW_RISK', risks:[], details:[{type:'Exchange',score:92,severity:'LOW_RISK'}],
  }}},
});
module.exports={request,analysis};
