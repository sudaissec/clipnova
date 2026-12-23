'use strict';
const http=require('http');
const {createApp}=require('./lib/app');
const app=createApp();
if(require.main===module){
  const port=Number(process.env.PORT)||3000;
  http.createServer(app.handler).listen(port,()=>console.log(`ClipNova listening on http://localhost:${port}`));
}
module.exports=app.handler;
