# Ücretsiz GPU prototipi (Agnes alternatifi)

## Neden Kaggle?
İlk deneme için Kaggle Notebook seçildi. Ücretsiz GPU oturumu ile kısa bir açık kaynak model denemesi yapacağız. Ücretsiz GPU kotası, donanım tahsisi ve oturum süresi garanti değildir. Google Colab'ın ücretsiz yönetilen çalışma alanı kuralları uzaktan web arayüzü/worker olarak kullanımı kısıtladığı için onu sürekli servis gibi bağlamıyoruz.

## İlk model
Lightricks LTX-Video 2B distilled. Büyük 13B model yerine daha küçük 2B varyantı seçildi. İlk test 384x640 çözünürlükte 49 kare ile sınırlandırıldı. Bu, modelin kalitesinin nihai ürün standardında olduğu anlamına gelmez; yalnızca GPU inference'ın çalıştığını doğrulamak içindir.

## Başlatma
1. Kaggle hesabına giriş yap.
2. Notebooks bölümünden New Notebook oluştur.
3. Sağdaki Settings > Accelerator bölümünden GPU seç.
4. Bu depodaki `gpu-prototype/ltx_video_kaggle.ipynb` notebook'unu içeri aktar veya kod hücrelerini sırayla çalıştır.
5. İlk hücrede `nvidia-smi` çıktısında GPU görünmeli.
6. Kurulum ve model indirme tamamlandıktan sonra test hücresini çalıştır.
7. Son hücrelerde `ltx_test.mp4` oluşup oynatılabiliyorsa sonucu bize bildir.

## Önemli sınırlar
- Bu prototip ücretsiz GPU kotasına bağlıdır; sınırsız değildir.
- Kaggle notebook'u sürekli açık web servisi veya üretim worker'ı olarak kullanmıyoruz.
- İlk MP4 başarıyla üretilmeden Render'a entegrasyon yapmayacağız.
- Model lisansı ve kullanım koşulları için resmî LTX-Video deposunu kontrol et: https://github.com/Lightricks/LTX-Video
- Resmî inference talimatları ve 2B distilled config listesi bu depoda yer alır.

## Sonraki teknik aşama
Başarılı GPU testinden sonra aynı inference çağrısını bağımsız bir worker arayüzüne alacağız:
- `POST /jobs`: prompt ve üretim ayarlarını alır.
- `GET /jobs/:id`: queued/running/completed/failed durumunu döndürür.
- MP4 çıktısı: dosya deposuna aktarılır ve Render uygulamasına güvenli URL ile bildirilir.

Kaggle notebook oturumu bu API'nin kalıcı host'u olmayacak. Kalıcı worker için ayrıca erişilebilir GPU makinesi gerekir.
