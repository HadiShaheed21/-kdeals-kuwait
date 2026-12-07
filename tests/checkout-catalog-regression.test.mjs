import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
const fallback=createRequire(import.meta.url);
function load(file,deps={}) {const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;const m={exports:{}};new Function('require','module','exports',js)(n=>deps[n]??fallback(n),m,m.exports);return m.exports;}
const {validateOrderCatalog}=load('src/lib/validate-order-catalog.ts');
const item={productId:'test',variantId:'black',price:4.75,quantity:1};
const base={id:'test',nameEn:'STAGING TEST',nameAr:'اختبار',price:4.75,stock:4,active:true,image:'',variants:[{id:'black',active:true,stock:4,priceAdjustment:0,attributes:{}}]};
let products=[base], created=0;
const deps={ '@/lib/checkout':{validateCheckoutDetails:()=>({}),createWhatsAppOrderUrl:()=>{created++;return 'https://wa.me/example';}}, '@/lib/supabase/cms/repository':{readPublicCmsSnapshot:async()=>({products:[{id:'uuid',legacy_id:'test'}]})}, '@/lib/supabase/cms/mappers':{mapCmsSnapshotToLocalShape:()=>({products,whatsappNumber:'96565843535'})}, '@/lib/storefront-data-source':{isSupabaseStorefrontEnabled:()=>true}, '@supabase/supabase-js':{createClient:()=>({from:()=>({select:()=>({in:()=>({range:async()=>({data:[{product_id:'uuid'}],error:null})})})})})}, '@/lib/validate-order-catalog':{validateOrderCatalog}};
const {prepareWhatsAppOrder}=load('src/app/(customer)/checkout/actions.ts',deps);
const details=Object.fromEntries(['fullName','phone','alternatePhone','governorate','area','block','street','building','floorApartment','notes'].map(x=>[x,'test']));
process.env.NEXT_PUBLIC_SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';
for(const [label,change] of [ ['changed price',p=>({...p,price:5})],['insufficient stock',p=>({...p,variants:[{...p.variants[0],stock:0}]})],['unpublished',p=>({...p,active:false})],['archived',()=>null],['unavailable variant',p=>({...p,variants:[{...p.variants[0],active:false}]})] ]) test(`checkout rejects ${label} before creating a WhatsApp URL`,async()=>{const changed=change(base);products=changed?[changed]:[];created=0;const result=await prepareWhatsAppOrder([item],details,'en');assert.equal(result.error,'catalog_changed');assert.equal(result.url,undefined);assert.equal(created,0);});
