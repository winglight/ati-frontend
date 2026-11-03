import i18n from '@i18n';
import {reportRequest,ReportRequestError} from './reportsApi';
import {optimizationRequestReason} from './optimizationPresentation';

const assert=(condition:unknown,message:string):void=>{if(!condition)throw new Error(message);};
const equal=(actual:unknown,expected:unknown,message:string):void=>assert(actual===expected,`${message}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
const originalFetch=globalThis.fetch;
const originalLanguage=i18n.language;
const privateMessage='private order 987 {"detail":"secret"}';
type TestCase={name:string;body:string;code?:string;status?:number;message:(status:number)=>string};
const json=(value:unknown)=>JSON.stringify(value);
const unavailable=()=>String(i18n.t('reports.combinations.reasonUnavailable'));
const failed=(status:number)=>String(i18n.t('reports.requestFailed',{status}));
const longCode='A'.repeat(129);
const maxCode='A'.repeat(128);
const cases:TestCase[]=[
  {name:'known combination string',body:json({detail:'OPERATION_CONFLICT'}),code:'OPERATION_CONFLICT',message:()=>String(i18n.t('reports.combinations.reasons.OPERATION_CONFLICT'))},
  {name:'known optimization string',body:json({detail:'MARKET_DATA_UNAVAILABLE'}),code:'MARKET_DATA_UNAVAILABLE',message:unavailable},
  {name:'cloud binding object code',body:json({detail:{code:'cloud_binding_required',message:'Bind your Cloud account'}}),code:'cloud_binding_required',status:403,message:()=> 'Bind your Cloud account'},
  {name:'cloud membership object code',body:json({detail:{code:'cloud_membership_expired',message:'Membership expired'}}),code:'cloud_membership_expired',status:403,message:()=> 'Membership expired'},
  {name:'cloud upgrade object code',body:json({detail:{code:'cloud_subscription_upgrade_required',message:'Upgrade required'}}),code:'cloud_subscription_upgrade_required',status:403,message:()=> 'Upgrade required'},
  {name:'near cloud code suffix rejected',body:json({detail:{code:'cloud_binding_required_extra',message:privateMessage}}),message:()=>privateMessage},
  {name:'near cloud code spelling rejected',body:json({detail:{code:'cloud_membership_expire',message:privateMessage}}),message:()=>privateMessage},
  {name:'near cloud code mixed case rejected',body:json({detail:{code:'cloud_subscription_upgrade_Required',message:privateMessage}}),message:()=>privateMessage},
  {name:'unknown uppercase string',body:json({detail:'PRIVATE_ORDER_ID_987'}),code:'PRIVATE_ORDER_ID_987',message:unavailable},
  {name:'object known combination code takes legacy precedence',body:json({detail:{code:'OPERATION_CONFLICT',message:privateMessage}}),code:'OPERATION_CONFLICT',message:()=>String(i18n.t('reports.combinations.reasons.OPERATION_CONFLICT'))},
  {name:'object code with private message preserves legacy message',body:json({detail:{code:'MARKET_DATA_UNAVAILABLE',message:privateMessage}}),code:'MARKET_DATA_UNAVAILABLE',message:()=>privateMessage},
  {name:'object with only private message',body:json({detail:{message:privateMessage}}),message:()=>privateMessage},
  {name:'mixed case detail',body:json({detail:'Market_Data_Unavailable'}),message:()=> 'Market_Data_Unavailable'},
  {name:'lowercase object code',body:json({detail:{code:'lower_case',message:privateMessage}}),message:()=>privateMessage},
  {name:'spaces in detail',body:json({detail:'ORDER ID 987'}),message:()=> 'ORDER ID 987'},
  {name:'id and JSON in detail',body:json({detail:privateMessage}),message:()=>privateMessage},
  {name:'id and JSON in object code',body:json({detail:{code:privateMessage,message:'ordinary message'}}),message:()=> 'ordinary message'},
  {name:'one character does not satisfy minimum',body:json({detail:'A'}),message:()=> 'A'},
  {name:'maximum length code',body:json({detail:maxCode}),code:maxCode,message:unavailable},
  {name:'overlength code',body:json({detail:longCode}),message:unavailable},
  {name:'missing detail',body:json({other:'value'}),message:failed},
  {name:'null detail',body:json({detail:null}),message:failed},
  {name:'non-string code',body:json({detail:{code:123}}),message:()=> '123'},
  {name:'non-JSON response',body:'gateway error',message:failed},
];
try {
  for(const lang of ['zh','en']){
    await i18n.changeLanguage(lang);
    for(const item of cases){
      const status=item.status??422;
      globalThis.fetch=async()=>new Response(item.body,{status,headers:{'Content-Type':'application/json'}});
      let caught:unknown;
      try {await reportRequest('/optimization','fake-token');} catch(error){caught=error;}
      assert(caught instanceof ReportRequestError,`${lang} ${item.name}: ReportRequestError expected`);
      const error=caught as ReportRequestError;
      equal(error.name,'ReportRequestError',`${lang} ${item.name}: name`);
      equal(error.status,status,`${lang} ${item.name}: status`);
      equal(error.code,item.code,`${lang} ${item.name}: code`);
      equal(error.message,item.message(status),`${lang} ${item.name}: legacy message`);
      if(item.code==='PRIVATE_ORDER_ID_987'||item.code===maxCode||!item.code){
        equal(optimizationRequestReason(error.code,lang==='zh'),null,`${lang} ${item.name}: no unknown code rendered as UI diagnosis`);
      }
    }
    const zh=lang==='zh';
    equal(optimizationRequestReason('MARKET_DATA_UNAVAILABLE',zh),zh?'行情数据暂不可用。':'Market data is unavailable.',`${lang} known UI reason`);
    equal(optimizationRequestReason('cloud_binding_required',zh),zh?'需要绑定 Cloud 账号以核验会员。':'Bind a Cloud account to verify membership.',`${lang} cloud binding UI reason`);
    equal(optimizationRequestReason('cloud_membership_expired',zh),zh?'Cloud 会员已过期或无效。':'Cloud membership has expired or is invalid.',`${lang} cloud membership UI reason`);
    equal(optimizationRequestReason('cloud_subscription_upgrade_required',zh),zh?'当前会员套餐不包含此功能。':'This feature is not included in the current membership plan.',`${lang} cloud upgrade UI reason`);
  }
} finally {globalThis.fetch=originalFetch;await i18n.changeLanguage(originalLanguage);}
console.log('ReportRequestError preserves legacy message and status while exposing only permitted codes');
