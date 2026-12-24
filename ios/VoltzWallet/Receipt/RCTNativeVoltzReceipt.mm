#import "RCTNativeVoltzReceipt.h"

// The generated Swift header declares the app delegate's ReactNativeDelegate, whose superclass it
// brings in with @import, which Objective-C++ without C++ modules skips. Importing the superclass
// header first lets this file read the header.
#import <React-RCTAppDelegate/RCTDefaultReactNativeFactoryDelegate.h>

#import "VoltzWallet-Swift.h"

@implementation RCTNativeVoltzReceipt

+ (NSString *)moduleName
{
  return @"NativeVoltzReceipt";
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeVoltzReceiptSpecJSI>(params);
}

- (void)lockState:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [VoltzReceiptCore.shared lockState:^(NSString *state) {
    resolve(state);
  }];
}

- (void)writePdf:(NSString *)png
             pdf:(NSString *)pdf
         widthMm:(double)widthMm
         resolve:(RCTPromiseResolveBlock)resolve
          reject:(RCTPromiseRejectBlock)reject
{
  [VoltzReceiptCore.shared writePdf:png
      pdf:pdf
      widthMm:widthMm
      resolve:^{
        resolve(nil);
      }
      reject:^(NSString *code, NSString *message) {
        reject(code, message, nil);
      }];
}

- (void)printAvailable:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [VoltzReceiptCore.shared printAvailable:^(BOOL available) {
    resolve(@(available));
  }];
}

- (void)print:(NSString *)png
         name:(NSString *)name
      widthMm:(double)widthMm
      resolve:(RCTPromiseResolveBlock)resolve
       reject:(RCTPromiseRejectBlock)reject
{
  [VoltzReceiptCore.shared print:png
      name:name
      widthMm:widthMm
      resolve:^(NSString *word) {
        resolve(word);
      }
      reject:^(NSString *code, NSString *message) {
        reject(code, message, nil);
      }];
}

- (void)pickPrinter:(NSString *_Nullable)current
            resolve:(RCTPromiseResolveBlock)resolve
             reject:(RCTPromiseRejectBlock)reject
{
  [VoltzReceiptCore.shared pickPrinter:current
      resolve:^(NSDictionary<NSString *, NSString *> *_Nullable printer) {
        resolve(printer);
      }
      reject:^(NSString *code, NSString *message) {
        reject(code, message, nil);
      }];
}

- (void)reachPrinter:(NSString *)url
             resolve:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject
{
  [VoltzReceiptCore.shared reachPrinter:url
                                resolve:^(BOOL available) {
                                  resolve(@(available));
                                }];
}

- (void)printTo:(NSString *)png
           name:(NSString *)name
        widthMm:(double)widthMm
            url:(NSString *)url
        resolve:(RCTPromiseResolveBlock)resolve
         reject:(RCTPromiseRejectBlock)reject
{
  [VoltzReceiptCore.shared printTo:png
      name:name
      widthMm:widthMm
      url:url
      resolve:^(NSString *word) {
        resolve(word);
      }
      reject:^(NSString *code, NSString *message) {
        reject(code, message, nil);
      }];
}

@end
