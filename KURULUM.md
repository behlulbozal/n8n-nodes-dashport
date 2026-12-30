# Dashport ve n8n

Bu paket kendi sunucunuzda çalışan n8n içindir. Web ve mobil panel, veriyi doğrudan n8n’in HTTPS adresinden alır. Entegrasyon için veritabanı parolası gerekmez.

[Sürüm farkları ve geçiş adımları](https://github.com/behlulbozal/n8n-nodes-dashport/blob/main/CHANGELOG.md) · [Asistanlar için JSON](https://raw.githubusercontent.com/behlulbozal/n8n-nodes-dashport/main/releases.json)

Güncelleyen asistan Dashport MCP’de `get_n8n_nodes` aracına kurulu paket sürümünü `{"since_version":"1.2.1"}` biçiminde verebilir. Yalnızca daha yeni sürümlerdeki değişiklikleri görür. Paket sürümü ile akıştaki `typeVersion` ayrı değerlerdir. Dashport ve Dashport Tool için 1.1, Dashport Trigger için 1 kullanılır.

## Kurulum

[Başarılı paket kontrolünün](https://github.com/behlulbozal/n8n-nodes-dashport/actions/workflows/ci.yml) çıktısını indirip açın. Boş bir eklenti dizinine kurmak için n8n servis hesabıyla, `.tgz` dosyasının olduğu dizinde çalıştırın.

```sh
mkdir -p ~/.n8n/nodes
npm install --prefix ~/.n8n/nodes --ignore-scripts --omit=peer ./n8n-nodes-dashport-1.3.0.tgz
```

`--omit=peer` ile eklenti n8n’in sağladığı `n8n-workflow` modülünü kullanır. Bu kurulumu n8n 2.50.22 ile denedik. Mevcut dizinde başka eklentiler varsa onların gerektirdiği eş bağımlılıkları koruyun. Bu seçenek dizinin tamamına uygulanır.

Docker kullanıyorsanız kalıcı n8n veri dizinini seçin. Aynı sürümü tüm worker ve webhook süreçlerine kurun. n8n’i yeniden başlatın. Mevcut 1.0 akışları JSON alanlarını korur. Yeni seçim alanları için Dashport node’unun 1.1 sürümünü kullanın.

## İlk panel ve bildirim

1. [Panel iş akışını](examples/panel.workflow.json) içe aktarın. **Dashport Panel Access API** kimlik bilgisinde kullanıcıya özel rastgele token, müşteri kimliği ve varsa kiracı kimliğini girin. Tüm **Dashport Trigger** adımlarında aynı kimlik bilgisini seçin. İzin verilen web adresini kendi konsolunuzun HTTPS adresiyle eşleştirin.
2. [Örnek paneldeki](examples/n8n.panel.json) `https://n8n.example.test` adresini kendi n8n adresinizle değiştirin. Dashport’ta paneli yayınlayın. **Erişimi yönet → Backend tokenları** bölümünden her kullanıcıya kendi token’ını atayın.
3. Dashport’ta **Bildirimler** bölümünden bu ortama ait gönderici anahtarını alın. n8n’de **Dashport Sender API** kimlik bilgisine kaydedin. Panel akışındaki üç **Panel Session** adımına bu kimlik bilgisini bağlayıp akışı yayınlayın. Panelde görev tablosunu ve özet sayfasını kontrol edin. Anahtarı panel JSON’una veya bağlantılara eklemeyin.
4. Telefonda paneli açıp bildirimlere izin verin. Etkileşimli bildirimlerin çalışması için Dashport sunucusunda ve mobil uygulamada bildirimler etkin olmalı. Bildirim şablonunu hazırlayıp incelemeye gönderin. Şablonun onaylanan sürümünü, hedef sayfayı ve alıcıyı n8n’de seçin.
5. İlk deneme için [onay akışını](examples/approval.workflow.json) açın. **Question → Send and Wait for Response → Approval** seçilidir. Gönderici, onay şablonu ve alıcıyı ayarlayın. Varsa şablon değişkenlerini **Add Variable** ile eşleyin. Akışı çalıştırın ve telefonda bildirime dokunun. Web ve mobilde **Bekleyen sorular** bölümünden de yanıt verebilirsiniz.

## Hangi örneği açmalıyım?

| İhtiyaç | İçe aktarılacak akış |
| --- | --- |
| Panelin HTTPS uçlarını, cihaz kaydını ve yanıtları bağlamak | [Panel](examples/panel.workflow.json) |
| Bağlı paneli, sayfaları, göstergeleri, onaylı şablonları ve etkin alıcıları görmek | [Dizin](examples/directory.workflow.json) |
| Tek kişiye bildirim veya soru göndermek | [Gönderim](examples/send.workflow.json) |
| Evet/hayır veya metin yanıtı beklemek | [Yanıt bekleme](examples/wait.workflow.json) |
| Onayla, reddet, açıklama iste ve karar yok dallarını ayırmak | [Onay](examples/approval.workflow.json) |
| Onaylı 2–10 seçenekten birini seçtirmek | [Tek seçim](examples/choice.workflow.json) |
| En fazla 8 metin alanından oluşan bir form toplamak | [Form](examples/form.workflow.json) |
| Bildirime dokununca belirli bir sayfayı açmak | [Sayfa](examples/open-page.workflow.json) |
| Kullanıcı onayıyla tek bir göstergeyi yenilemek | [Yenileme](examples/refresh.workflow.json) |
| Önceki adımdan gelen belgeyi veya bir HTTPS bağlantısını paylaşmak | [Dosya](examples/file.workflow.json) |
| Listeden seçilen 1–30 kişiye normal bildirim göndermek | [Toplu gönderim](examples/broadcast.workflow.json) |
| Kendi sohbet modelinizi bağlayıp tek kişiye onay isteği göndermek | [AI Agent](examples/agent.workflow.json) |

Örnekler kapalı gelir. Görev tablosu ve `overview` sayfasındaki `open_tasks` göstergesi örnek veri döndürür. Kendi HTTPS işlemlerinizi bağlayın. Örnek form, kaydı saklamadan alındı yanıtı verir.

## Role göre bildirim gönderme

1. Düz rol bildirimi için paketin en az 1.2.0, ekip sorusu için en az 1.3.0 sürümünü kullanın. **Dashport** veya **Dashport Tool** düğümünde **Notification → Send to Role** seçin.
2. İlgili panelin gönderici anahtarını ve onaylı düz bildirim veya ekip sorusu şablonunu seçin. **Role Name or ID** alanında ekip rolünü veya özel arayüz rolünü seçin. Listeyi Dashport `GET /api/v1/push/roles` üzerinden getirir.
3. Her olay için tek girdi gönderin. İş akışı ekip sahibi için `role:owner`, örneğin muhasebe arayüz rolü için `ui_role:muhasebe` değerini saklar. Agent kullanırken işlem, rol ve şablon iş akışında sabit kalır. Bu alanlara ifade veya model çıktısı girmeyin.

Dashport her gönderimde güncel rol üyeliğini ve uygun cihazları kontrol eder. Yeni telefonda Dashport hesabınıza girip bildirimlere izin verin. Listenizde bulunan yayımlanmış panellerden düz bildirimler ve ekip soruları otomatik gelir. Paneli açmak, CRM’e girmek veya ikinci kez izin vermek gerekmez. İstediğiniz paneli Bildirimler ekranından kapatabilirsiniz. n8n’de alıcı kimliği güncellemeniz veya **Get Users** çalıştırmanız gerekmez.

Bir defada en fazla 30 cihaza gönderim yapılabilir. Toplam sonucu `data.status` ve `data.sent` alanlarından okuyun. `no_recipients` dönerse rol üyeliğini, panelin hesaba eklenip eklenmediğini ve Bildirimler ekranında açık olduğunu kontrol edin. Müşteri iş akışına bağlı soru, onay, dosya ve gösterge yenileme işlemleri için tekil alıcı seçin.

## Ekip sorusu gönder ve yanıtı al

**Bildirimler ve sorular** bölümünde **Yeni bildirim tipi** ile bir ekip sorusu oluştur. Metin, evet/hayır, onay, seçim veya form kullanabilirsin. API ile oluştururken `team_answer_type` alanını seç. Müşteri iş akışları için kullanılan `answer_type` alanını boş bırak. Normal bildirim açıldığında yalnızca hedef paneli açar.

`n8n-nodes-dashport` paketinin 1.3.0 ve sonraki sürümlerinde **Notification → Send to Role** ile rolü ve onaylı ekip sorusunu seç. Bir metin değişkeni ve metin yanıtı en fazla 2.000 karakter alır. Şablonun kendi sınırı daha düşük olabilir. Tam soru metni en fazla 2.400, telefonun bildirim önizlemesi 500 karakterdir.

Önceki mesajları göstermek için **Include Conversation** seçeneğini açıp **Conversation** alanına eskiden yeniye mesajları ekle. Bu alan API’de `conversation` olarak gönderilir. Örneğin

```json
[
  {"role":"user","content":"Yarın montaj yapabilir misiniz?"},
  {"role":"assistant","content":"Ekibe soruyorum."}
]
```

Geçmiş isteğe bağlıdır. En fazla 20 mesaj, mesaj başına 2.000 karakter ve toplam 24.000 bayt JSON gönder. Yalnızca rolün tamamıyla paylaşılabilecek mesajları ekle. Geçmiş telefonun bildirim önizlemesinde görünmez. Alıcı, sorunun üzerindeki **Sohbet geçmişi** bölümünü açabilir.

Bildirime dokununca soru açılır. **Daha sonra** ile kapatırsan soruyu ana ekranda veya panelde **Bekleyen sorular** altında bulursun. İlk yanıt soruyu ekip için kapatır. Panel sahibi ve yöneticileri yanıtı **Ekip yanıtları** altında görebilir.

**Question → Get Team Reply** işlemine ilk gönderimin `data.id` değerini ve aynı gönderici anahtarını ver. `data.status` değeri `pending` ise daha sonra tekrar sorgula. Yalnızca `answered` durumunda `data.answer` alanını işle. Gönderimden itibaren 24 saat dolunca yanıt okunamaz. Süre dolduğunda `expired` veya temizlikten sonra 404 döner. Gönderim adımı yanıt beklemez ve önceki çalışmayı kendiliğinden sürdürmez.

## Müşteri yanıtları ve tekrar gönderim

- **Get Users** kişisel bilgiler yerine alıcı kimliklerini döndürür. Seçici ilk 500 kimliği gösterir. **Return All** tüm sayfaları okur. Gönderici anahtarı yalnızca verildiği panel ortamına erişir.
- Yanıtı aynı çalışmada beklemek için **Send and Wait for Response** altında soru türünü seçin. Panel ve gönderim aynı n8n sunucusunda aynı gönderici anahtarını kullanmalı. n8n kendi imzalı HTTPS bekleme adresine ulaşabilmeli. Tek girdi kullanın ve **Execute Once** kapalı kalsın.
- Yalnızca `$json.data.status === 'answered'` olduğunda `$json.data.answer` değerini işleyin. Onay yanıtları `approve`, `reject` ve `clarify` olabilir. `timed_out` ve `no_recipients` için ayrı işlem tanımlayın.
- Beklemeden göndermek için **Send Approval Request**, **Send Multiple Choice** veya **Request Form Input** seçin. Yanıtı panel akışında **Acknowledge reply** sonrasında işleyin. `wait_status` değeri `resumed` ise asıl akış zaten çalışır. `resume_failed` durumunda yanıtı bu dalda güvenli biçimde ele alın.
- Her gönderim kendi `request_id` değerini üretir. Tekrar denemeler arasında aynı olay için **Delivery Options → Request ID** alanına sabit bir olay kimliği girin. Değişen içerikle aynı kimliği kullanmak çakışmaya yol açar. Toplu gönderimde `data.receipts` alanını kontrol edin.

## Dosya paylaşımı

**Input Binary File** için dosya şablonunun onaylı adresi, n8n’in dışarıya açık HTTPS kök adresi olmalı. Örnekteki metin dosyasını üreten adımları kendi PDF veya belge kaynağınızla değiştirebilirsiniz. Dosya alanı varsayılan olarak `data`, bağlantının ömrü 60 dakikadır. Süreyi 1–1440 dakika arasında ayarlayabilirsiniz.

Dosya n8n’de kalır. Kalıcı dosya depolamasını etkinleştirin ve dosyayı bağlantı süresince saklayın. İmzalı bağlantıyı bilen herkes süre dolana kadar indirebilir. Bağlantıyı günlüklere yazmayın. **HTTPS URL** seçeneği, onaylı dosya sunucunuzdaki hazır bağlantılar içindir. `opened` dosyayı açma isteğinin iletildiğini gösterir.
