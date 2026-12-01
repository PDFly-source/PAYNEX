package com.paynex.owner
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
object PaynexApi {
    fun request(base:String,path:String,method:String="GET",key:String,body:JSONObject?=null):JSONObject {
        require(base.startsWith("https://",true)) { "HTTPS Worker URL required" }
        val c=URL(base.trimEnd('/')+path).openConnection() as HttpURLConnection
        c.requestMethod=method; c.connectTimeout=15000; c.readTimeout=15000
        c.setRequestProperty("Accept","application/json"); c.setRequestProperty("x-api-key",key)
        if(body!=null){c.doOutput=true;c.setRequestProperty("Content-Type","application/json");c.outputStream.use{it.write(body.toString().toByteArray())}}
        val code=c.responseCode; val stream=if(code in 200..299)c.inputStream else c.errorStream
        val raw=stream?.bufferedReader()?.use{it.readText()} ?: "{}"; c.disconnect()
        if(code !in 200..299) throw IllegalStateException("PAYNEX API HTTP $code: $raw")
        return JSONObject(raw)
    }
}
