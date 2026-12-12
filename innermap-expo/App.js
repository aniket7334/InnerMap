// InnerMap for Expo: the InnerMap app (3D Earth, maps, search, place cards, directions and
// navigation) running inside a WebView, from its hosted address. The phone parts that a WebView
// cannot do on its own come from Expo:
//   - GPS: Expo Location asks for permission; the WebView then gives the page your position
//   - spoken directions: Expo Speech (the page's speechSynthesis calls are passed on to it)
//   - voice search: the phone's speech recognition (the page's webkitSpeechRecognition)
//   - Share: the phone's share sheet (the page's navigator.share)
//   - links to other sites (Wikipedia, photo pages) open in the phone's browser
//   - the Android back button goes back inside the app
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Platform, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import { WebView } from 'react-native-webview';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';

const APP_URL = 'https://inner-map-mu.vercel.app/';
const APP_HOST = new URL(APP_URL).host;

// Runs in the page before its own code: hands speech and sharing over to the phone.
const BRIDGE = `
(function () {
  var post = function (msg) { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); };
  window.__INNERMAP_EXPO__ = true;
  function Utterance(text) { this.text = text || ''; this.lang = 'en-IN'; this.rate = 1; this.pitch = 1; this.voice = null; }
  window.SpeechSynthesisUtterance = Utterance;
  window.speechSynthesis = {
    speaking: false,
    getVoices: function () { return []; },
    speak: function (u) { post({ type: 'speak', text: u.text, lang: (u.voice && u.voice.lang) || u.lang, rate: u.rate }); },
    cancel: function () { post({ type: 'stopSpeaking' }); },
    pause: function () {}, resume: function () {},
    addEventListener: function () {}, removeEventListener: function () {}
  };
  // voice search: the page talks to a stand-in for the browser's speech recognition; the phone
  // listens and the words come back through window.__imVoice
  function Recognition() { this.lang = 'en-IN'; this.interimResults = false; this.maxAlternatives = 1; this.continuous = false; }
  Recognition.prototype.start = function () { window.__imRec = this; post({ type: 'listen', lang: this.lang }); };
  Recognition.prototype.stop = function () { post({ type: 'listenStop' }); };
  Recognition.prototype.abort = function () { post({ type: 'listenStop' }); };
  Recognition.prototype.addEventListener = function () {};
  window.SpeechRecognition = window.webkitSpeechRecognition = Recognition;
  window.__imVoice = function (type, data) {
    var r = window.__imRec;
    if (!r) return;
    if (type === 'result') {
      var list = [[{ transcript: data, confidence: 1 }]];
      list[0].isFinal = true;
      r.onresult && r.onresult({ results: list, resultIndex: 0 });
    } else if (type === 'error') {
      r.onerror && r.onerror({ error: data });
    } else if (type === 'end') {
      window.__imRec = null;
      r.onend && r.onend();
    }
  };
  navigator.share = function (data) {
    post({ type: 'share', title: data && data.title, text: data && data.text, url: data && data.url });
    return Promise.resolve();
  };
})();
true;
`;

export default function App() {
  const web = useRef(null);
  const canGoBack = useRef(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [gpsAsked, setGpsAsked] = useState(false);

  // GPS permission before the page asks for your position
  useEffect(() => {
    Location.requestForegroundPermissionsAsync()
      .catch(() => {})
      .finally(() => setGpsAsked(true));
  }, []);

  // voice search: the phone's recogniser -> the page (result, error, end)
  useEffect(() => {
    const send = (type, data) => web.current?.injectJavaScript(`window.__imVoice && window.__imVoice(${JSON.stringify(type)}, ${JSON.stringify(data ?? null)}); true;`);
    const subs = [
      ExpoSpeechRecognitionModule.addListener('result', (e) => e.isFinal && send('result', e.results?.[0]?.transcript || '')),
      ExpoSpeechRecognitionModule.addListener('error', (e) => send('error', e.error)),
      ExpoSpeechRecognitionModule.addListener('end', () => send('end')),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);

  // Android back button: back inside the app, else leave it
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack.current) {
        web.current?.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, []);

  const onMessage = useCallback((e) => {
    let msg;
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === 'speak' && msg.text) {
      Speech.stop();
      Speech.speak(msg.text, { language: msg.lang || 'en-IN', rate: msg.rate || 1 });
    } else if (msg.type === 'stopSpeaking') {
      Speech.stop();
    } else if (msg.type === 'listen') {
      const send = (type, data) => web.current?.injectJavaScript(`window.__imVoice && window.__imVoice(${JSON.stringify(type)}, ${JSON.stringify(data ?? null)}); true;`);
      ExpoSpeechRecognitionModule.requestPermissionsAsync()
        .then((p) => {
          if (!p.granted) {
            send('error', 'not-allowed');
            send('end');
            return;
          }
          Speech.stop(); // don't hear our own voice guidance
          ExpoSpeechRecognitionModule.start({ lang: msg.lang || 'en-IN', interimResults: false, maxAlternatives: 1, continuous: false });
        })
        .catch(() => {
          send('error', 'service-not-allowed');
          send('end');
        });
    } else if (msg.type === 'openLocationSettings') {
      if (Platform.OS === 'android') Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS').catch(() => Linking.openSettings());
      else Linking.openSettings();
    } else if (msg.type === 'listenStop') {
      ExpoSpeechRecognitionModule.stop();
    } else if (msg.type === 'share') {
      const message = [msg.text, msg.url].filter(Boolean).join(' ');
      Share.share({ title: msg.title, message, url: msg.url }).catch(() => {});
    }
  }, []);

  // pages of other sites open in the phone's browser, not inside the app
  const onShouldStart = useCallback((req) => {
    try {
      const u = new URL(req.url);
      if (u.protocol === 'about:' || u.protocol === 'data:' || u.protocol === 'blob:') return true;
      if (u.host === APP_HOST) return true;
      if (req.isTopFrame === false) return true;
      Linking.openURL(req.url).catch(() => {});
      return false;
    } catch {
      return true;
    }
  }, []);

  const retry = () => {
    setFailed(false);
    setLoading(true);
    web.current?.reload();
  };

  return (
    // full screen, edge to edge: the InnerMap page keeps itself clear of the status bar and the
    // system bars (viewport-fit=cover + safe-area insets), like the Android app
    <View style={styles.root}>
        <StatusBar style="dark" />
        {gpsAsked && (
          <WebView
            ref={web}
            source={{ uri: APP_URL }}
            style={styles.web}
            injectedJavaScriptBeforeContentLoaded={BRIDGE}
            onMessage={onMessage}
            onShouldStartLoadWithRequest={onShouldStart}
            onNavigationStateChange={(s) => (canGoBack.current = s.canGoBack)}
            onLoadEnd={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setFailed(true);
            }}
            geolocationEnabled
            webviewDebuggingEnabled
            javaScriptEnabled
            domStorageEnabled
            cacheEnabled
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            setSupportMultipleWindows={false}
            allowsBackForwardNavigationGestures
            pullToRefreshEnabled={false}
            overScrollMode="never"
            textZoom={100}
          />
        )}
        {loading && !failed && (
          <View style={styles.cover} pointerEvents="none">
            <ActivityIndicator size="large" color="#4f46e5" />
            <Text style={styles.coverText}>Opening InnerMap…</Text>
          </View>
        )}
        {failed && (
          <View style={styles.cover}>
            <Text style={styles.title}>InnerMap can{"'"}t be reached</Text>
            <Text style={styles.coverText}>Check your internet connection and try again.</Text>
            <Pressable style={styles.button} onPress={retry}>
              <Text style={styles.buttonText}>Try again</Text>
            </Pressable>
          </View>
        )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#ffffff' },
  web: { flex: 1, backgroundColor: '#05070d' },
  cover: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    padding: 24,
    backgroundColor: '#05070d',
  },
  title: { color: '#fff', fontSize: 20, fontWeight: '700' },
  coverText: { color: '#cbd5e1', fontSize: 15, textAlign: 'center' },
  button: { marginTop: 6, paddingHorizontal: 26, paddingVertical: 13, borderRadius: 26, backgroundColor: '#4f46e5' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
