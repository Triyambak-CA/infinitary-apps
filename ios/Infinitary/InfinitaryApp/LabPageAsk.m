// The live walk's own probe, on this temporary branch alone: told by the walk, the app's own pages ask for the camera
// and microphone themselves, past the card's frame and the app's bridge, and each answer goes to a file the walk reads.
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <notify.h>
static void labSay(NSString *line) {
  NSString *path = @"/tmp/infinitary-capture-lab.txt";
  NSString *kept = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil];
  [[(kept ? kept : @"") stringByAppendingFormat:@"%@\n", line] writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
}
static void labWalk(UIView *view) {
  if ([view isKindOfClass:WKWebView.class]) {
    WKWebView *web = (WKWebView *)view;
    [web callAsyncJavaScript:@"try{const s=await navigator.mediaDevices.getUserMedia({video:true,audio:true});const n=s.getTracks().length;s.getTracks().forEach(t=>t.stop());return 'OPENED '+n}catch(e){return (e&&e.name)||String(e)}"
                   arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld
           completionHandler:^(id answer, NSError *error) {
             labSay([NSString stringWithFormat:@"page itself asks: %@", answer ? answer : error.localizedDescription]);
           }];
  }
  for (UIView *child in view.subviews) labWalk(child);
}
__attribute__((constructor)) static void labStart(void) {
  int token;
  notify_register_dispatch("lab.main", &token, dispatch_get_main_queue(), ^(int each) {
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes)
      if ([scene isKindOfClass:UIWindowScene.class])
        for (UIWindow *window in ((UIWindowScene *)scene).windows) labWalk(window);
  });
}
